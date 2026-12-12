import email
import importlib.util
from pathlib import Path
import sqlite3
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "categorizer", Path(__file__).parents[1] / "modules/system/mail-categorizer.py"
)
categorizer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(categorizer)


class FakeIMAP:
    capabilities = (b"IMAP4REV1", b"MOVE")

    def __init__(self):
        self.calls = []
        self.validity = b"1"
        self.fail_move = False

    def select(self, folder, readonly):
        self.calls.append(("select", folder, readonly))
        return "OK", [b"1"]

    def response(self, key):
        return key, [self.validity]

    def capability(self):
        return "OK", [b" ".join(self.capabilities)]

    def uid(self, command, *args):
        self.calls.append((command, *args))
        if command == "SEARCH":
            return "OK", [b"42"]
        if command == "MOVE":
            return ("NO", [b"failed"]) if self.fail_move else ("OK", [])
        if args[1] == "(RFC822.SIZE)":
            return "OK", [b"1 (UID 42 RFC822.SIZE 80)"]
        return "OK", [(b"1 (UID 42 BODY[] {80}", b"List-Unsubscribe: <mailto:leave@example.org>\r\n\r\nHello")]


class CategorizerTest(unittest.TestCase):
    def setUp(self):
        self.config = {
            "sourceFolder": "INBOX", "move": False, "spamScore": 15,
            "spamFolder": "Spam", "batchSize": 100, "maxMessageBytes": 1000,
            "rspamdUrl": "http://127.0.0.1:11333/checkv2",
            "rules": [{"folder": "Newsletters", "headers": {"List-Unsubscribe": ".+"}}],
        }
        self.client = FakeIMAP()
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE processed (scope TEXT, uid TEXT, PRIMARY KEY (scope, uid))")
        self.scans = 0

    def scan(self, raw, url):
        self.scans += 1
        return 0

    def run_scan(self):
        categorizer.process(self.client, self.config, self.db, "account", self.scan)

    def test_report_preserves_mail_and_read_flags(self):
        self.run_scan()
        self.assertEqual(self.client.calls[0], ("select", '"INBOX"', True))
        self.assertIn(("FETCH", b"42", "(BODY.PEEK[])"), self.client.calls)
        self.assertFalse(any(call[0] in ("MOVE", "STORE", "EXPUNGE", "COPY") for call in self.client.calls))

    def test_move_uses_uid_move_only(self):
        self.config["move"] = True
        self.run_scan()
        self.assertIn(("MOVE", b"42", '"Newsletters"'), self.client.calls)
        self.assertFalse(any(call[0] in ("STORE", "EXPUNGE", "COPY") for call in self.client.calls))

    def test_failed_move_is_retried(self):
        self.config["move"] = True
        self.client.fail_move = True
        with self.assertRaises(RuntimeError):
            self.run_scan()
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM processed").fetchone()[0], 0)
        self.client.fail_move = False
        self.run_scan()

    def test_state_handles_mode_rules_and_uidvalidity_changes(self):
        self.run_scan()
        self.run_scan()
        self.assertEqual(self.scans, 1)
        self.config["move"] = True
        self.run_scan()
        self.assertEqual(self.scans, 2)
        self.client.validity = b"2"
        self.run_scan()
        self.assertEqual(self.scans, 3)
        self.config["rules"][0]["folder"] = "Updates"
        self.run_scan()
        self.assertEqual(self.scans, 4)

    def test_failure_to_scan_does_not_mark_processed(self):
        def broken_scan(*args):
            raise TimeoutError()
        with self.assertRaises(TimeoutError):
            categorizer.process(self.client, self.config, self.db, "account", broken_scan)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM processed").fetchone()[0], 0)

    def test_missing_move_capability_refuses_mutations(self):
        self.config["move"] = True
        self.client.capabilities = (b"IMAP4REV1",)
        with self.assertRaises(RuntimeError):
            self.run_scan()
        self.assertFalse(any(call[0] == "MOVE" for call in self.client.calls))

    def test_move_uses_post_login_capabilities(self):
        self.config["move"] = True
        self.client.capabilities = (b"IMAP4REV1",)
        self.client.capability = lambda: ("OK", [b"IMAP4rev1 MOVE"])
        self.run_scan()
        self.assertIn(("MOVE", b"42", '"Newsletters"'), self.client.calls)

    def test_spam_precedes_categories_and_unmatched_stays_inbox(self):
        message = email.message_from_string("List-Unsubscribe: <mailto:leave@example.org>\n\nHello")
        self.assertEqual(categorizer.category_for(message, 15, self.config), "Spam")
        self.assertEqual(categorizer.category_for(message, 0, self.config), "Newsletters")
        self.assertIsNone(categorizer.category_for(email.message_from_string("Subject: Hello\n\n"), 0, self.config))

    def test_large_messages_are_not_downloaded(self):
        self.config["maxMessageBytes"] = 50
        self.run_scan()
        self.assertEqual(self.scans, 0)
        self.assertNotIn(("FETCH", b"42", "(BODY.PEEK[])"), self.client.calls)

    def test_folder_quoting(self):
        self.assertEqual(categorizer.quoted_folder('A "B"'), '"A \\"B\\""')
        with self.assertRaises(ValueError):
            categorizer.quoted_folder("Inbox\r\nLOGOUT")

    def test_scan_disables_delivery_time_greylisting(self):
        with patch.object(categorizer, "request_json", return_value={"score": 0}) as request:
            categorizer.scan(b"Subject: Test\n\nHello", "http://localhost/checkv2")
        headers = request.call_args.args[2]
        self.assertIn("GREYLIST_CHECK", headers["Settings"])
        self.assertEqual(headers["Flags"], "pass_all")


class FolderIMAP(FakeIMAP):
    def __init__(self):
        super().__init__()
        self.mail = {name: {} for name in ("INBOX", "Newsletters", "Promotions", "Junk")}
        self.selected = "INBOX"
        self.next_uid = 100

    def select(self, folder, readonly):
        self.selected = folder.strip('"')
        return super().select(folder, readonly)

    def move(self, source, uid, destination):
        raw = self.mail[source].pop(uid)
        self.next_uid += 1
        self.mail[destination][str(self.next_uid).encode()] = raw

    def uid(self, command, *args):
        self.calls.append((command, *args))
        if command == "SEARCH":
            return "OK", [b" ".join(self.mail[self.selected])]
        if command == "MOVE":
            if self.fail_move:
                return "NO", []
            self.move(self.selected, args[0], args[1].strip('"'))
            return "OK", []
        raw = self.mail[self.selected].get(args[0])
        if raw is None:
            return "OK", [None]
        if args[1] == "(RFC822.SIZE)":
            return "OK", [b"1 (RFC822.SIZE %d)" % len(raw)]
        return "OK", [(b"1 (BODY[]", raw)]


class LearningTest(unittest.TestCase):
    raw = b"Subject: Example\r\nList-Unsubscribe: <mailto:leave@example.org>\r\n\r\nAn example message for category training."

    def setUp(self):
        self.client = FolderIMAP()
        self.client.mail["INBOX"][b"1"] = self.raw
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE processed (scope TEXT, uid TEXT, PRIMARY KEY (scope, uid))")
        self.config = {
            "sourceFolder": "INBOX", "move": True, "spamScore": 15,
            "spamFolder": "Junk", "batchSize": 100, "maxMessageBytes": 1000,
            "rspamdUrl": "http://127.0.0.1:11333/checkv2",
            "rules": [{"folder": "Newsletters", "headers": {"List-Unsubscribe": ".+"}}],
            "learning": {"enable": True, "minExamples": 2, "confidence": 0.95,
                         "snapshotBatchSize": 100, "controllerUrl": "http://127.0.0.1:11334",
                         "classes": {"INBOX": "inbox", "Newsletters": "newsletters",
                                     "Promotions": "promotions", "Junk": "junk"}},
        }
        self.trained = []

    def train(self, raw, name, config):
        self.trained.append(name)

    def observe(self, trainer=None):
        return categorizer.observe_categories(self.client, self.config, self.db, "account", trainer or self.train)

    def test_initial_folders_are_baselined_without_training(self):
        self.client.mail["Newsletters"][b"2"] = b"Subject: Old mail\r\n\r\nHistorical newsletter."
        self.assertTrue(self.observe())
        self.observe()
        self.assertEqual(self.trained, [])

    def test_manual_moves_train_once_and_relabel(self):
        self.observe()
        self.client.move("INBOX", b"1", "Promotions")
        self.observe()
        self.observe()
        self.assertEqual(self.trained, ["promotions"])
        uid = next(iter(self.client.mail["Promotions"]))
        self.client.move("Promotions", uid, "Newsletters")
        self.observe()
        self.assertEqual(self.trained, ["promotions", "newsletters"])

    def test_automatic_moves_do_not_train(self):
        self.observe()
        categorizer.process(self.client, self.config, self.db, "account", lambda *_: 0)
        self.observe()
        self.assertEqual(self.trained, [])
        self.assertEqual(len(self.client.mail["Newsletters"]), 1)

    def test_correction_to_inbox_is_learned_and_not_refiled(self):
        self.observe()
        categorizer.process(self.client, self.config, self.db, "account", lambda *_: 0)
        uid = next(iter(self.client.mail["Newsletters"]))
        self.client.move("Newsletters", uid, "INBOX")
        self.observe()
        categorizer.process(self.client, self.config, self.db, "account", lambda *_: 0)
        self.assertEqual(self.trained, ["inbox"])
        self.assertEqual(len(self.client.mail["INBOX"]), 1)

    def test_duplicate_copies_are_not_training_examples(self):
        self.observe()
        self.client.mail["Promotions"][b"2"] = self.raw
        self.observe()
        self.assertEqual(self.trained, [])

    def test_failed_training_is_retried(self):
        self.observe()
        self.client.move("INBOX", b"1", "Promotions")
        def fail(*args):
            raise TimeoutError()
        with self.assertRaises(TimeoutError):
            self.observe(fail)
        self.observe()
        self.assertEqual(self.trained, ["promotions"])

    def test_snapshot_budget_defers_baseline(self):
        self.config["learning"]["snapshotBatchSize"] = 1
        self.client.mail["Newsletters"][b"2"] = b"Subject: Another\r\n\r\nOther mail."
        self.assertFalse(self.observe())
        self.assertIsNone(self.db.execute("SELECT 1 FROM category_baselines").fetchone())
        self.assertTrue(self.observe())
        self.assertEqual(self.trained, [])

    def test_failed_automatic_move_is_not_a_manual_correction(self):
        self.observe()
        self.client.fail_move = True
        with self.assertRaises(RuntimeError):
            categorizer.process(self.client, self.config, self.db, "account", lambda *_: 0)
        self.observe()
        self.assertEqual(self.trained, [])

    def test_uncertain_automatic_move_is_not_training(self):
        self.observe()
        original = self.client.uid
        def timeout_on_move(command, *args):
            if command == "MOVE":
                raise TimeoutError()
            return original(command, *args)
        self.client.uid = timeout_on_move
        with self.assertRaises(TimeoutError):
            categorizer.process(self.client, self.config, self.db, "account", lambda *_: 0)
        self.client.uid = original
        self.observe()
        self.assertEqual(self.trained, [])

    def test_learned_prediction_requires_examples_and_confidence(self):
        message = email.message_from_bytes(self.raw)
        result = {"symbols": {"MAIL_CATEGORY_PROMOTIONS": {"options": ["99.00%"]}}}
        self.assertEqual(categorizer.category_for(message, 0, self.config, result, {"promotions": 2}), "Newsletters")
        trained = {"promotions": 2, "newsletters": 2}
        self.assertEqual(categorizer.category_for(message, 0, self.config, result, trained), "Promotions")
        result["symbols"]["MAIL_CATEGORY_PROMOTIONS"]["options"] = ["70.00%"]
        self.assertEqual(categorizer.category_for(message, 0, self.config, result, trained), "Newsletters")
        result = {"symbols": {"MAIL_CATEGORY_INBOX": {"options": ["99.00%"]}}}
        trained["inbox"] = 2
        self.assertIsNone(categorizer.category_for(message, 0, self.config, result, trained))
        self.assertEqual(categorizer.category_for(message, 20, self.config, result, trained), "Junk")


if __name__ == "__main__":
    unittest.main()
