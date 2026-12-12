"""Categorize delivered IMAP mail without changing message bodies or read flags."""

import email
import email.policy
import hashlib
import imaplib
import json
import logging
import math
import os
from pathlib import Path
import re
import sqlite3
import ssl
import sys
import urllib.request


def category_for(message, score, config, result=None, trained=None):
    if score >= config["spamScore"]:
        return config["spamFolder"]
    learning = config.get("learning", {})
    if learning.get("enable") and result and trained:
        eligible = {name for name, count in trained.items()
                    if count >= learning["minExamples"]}
        if len(eligible) >= 2:
            for folder, name in learning["classes"].items():
                symbol = result.get("symbols", {}).get("MAIL_CATEGORY_" + name.upper(), {})
                for option in symbol.get("options", []):
                    match = re.fullmatch(r"(\d+(?:\.\d+)?)%", option)
                    if (match and name in eligible
                            and float(match[1]) / 100 >= learning["confidence"]):
                        return None if folder == config["sourceFolder"] else folder
    # Rules are ordered; all conditions in a rule must match.
    for rule in config["rules"]:
        if all(re.search(pattern, str(message.get(header, "")), re.IGNORECASE)
               for header, pattern in rule["headers"].items()):
            return rule["folder"]
    return None


def quoted_folder(folder):
    # Initial configuration uses ASCII folder names; refuse other names rather
    # than send invalid IMAP modified UTF-7 or silently select the wrong folder.
    folder.encode("ascii")
    if any(ord(char) < 32 or ord(char) == 127 for char in folder):
        raise ValueError("Control character in folder name")
    return '"' + folder.replace('\\', '\\\\').replace('"', '\\"') + '"'


def checked(response):
    status, data = response
    if status != "OK":
        # Server responses can include message contents or credentials.
        raise RuntimeError("IMAP command failed")
    return data


def request_json(raw, url, headers=None):
    request = urllib.request.Request(
        url, data=raw, headers={"Content-Type": "message/rfc822", **(headers or {})}, method="POST"
    )
    # Never send mail through an ambient HTTP proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=60) as response:
        if response.status == 208:
            return {"success": True, "already_learned": True}
        return json.load(response)


def scan(raw, url):
    # Delivered mail must still reach the statistical classifiers when a
    # delivery-time module (e.g. greylisting) would otherwise stop processing.
    result = request_json(raw, url, {
        "Flags": "pass_all",
        "Settings": json.dumps({"symbols_disabled": ["GREYLIST_CHECK", "GREYLIST_SAVE"]}),
    })
    score = float(result["score"])
    if not math.isfinite(score):
        raise ValueError("Invalid Rspamd score")
    return result


def initialize_learning(db):
    db.executescript('''
      CREATE TABLE IF NOT EXISTS category_messages (
        account TEXT, digest TEXT, folder TEXT, manual INTEGER NOT NULL DEFAULT 0,
        learned_class TEXT, PRIMARY KEY (account, digest));
      CREATE TABLE IF NOT EXISTS category_locations (
        account TEXT, folder TEXT, validity TEXT, uid TEXT, digest TEXT,
        PRIMARY KEY (account, folder, validity, uid));
      CREATE TABLE IF NOT EXISTS category_baselines (account TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS category_intents (
        account TEXT, digest TEXT, source TEXT, destination TEXT,
        PRIMARY KEY (account, digest));
    ''')


def message_digest(raw):
    return hashlib.sha256(raw).hexdigest()


def fetch_raw(client, uid, max_bytes):
    metadata = checked(client.uid("FETCH", uid, "(RFC822.SIZE)"))
    sizes = [re.search(rb"RFC822.SIZE (\d+)", item)
             for item in metadata if isinstance(item, bytes)]
    size = next((int(match[1]) for match in sizes if match), None)
    if size is None or size > max_bytes:
        return None
    fetched = checked(client.uid("FETCH", uid, "(BODY.PEEK[])"))
    return next((item[1] for item in fetched if isinstance(item, tuple)), None)


def train_category(raw, name, config):
    result = request_json(raw, config["learning"]["controllerUrl"] + "/learnclass",
                          {"Classifier": "mail_categories", "Class": name})
    # 208 means the content was already learned; retries are idempotent.
    if result.get("success") is True or result.get("error_code") == 208:
        return
    raise RuntimeError("Category training was not acknowledged")


def observe_categories(client, config, db, account, train=train_category):
    """Snapshot first, then learn only unique, user-directed folder changes."""
    initialize_learning(db)
    learning = config["learning"]
    current = {}
    fetched_count = 0
    for folder in learning["classes"]:
        checked(client.select(quoted_folder(folder), readonly=True))
        validity = client.response("UIDVALIDITY")[1]
        if not validity or not validity[0]:
            raise RuntimeError("Missing folder UIDVALIDITY")
        validity = validity[0].decode()
        data = checked(client.uid("SEARCH", None, "ALL"))
        for uid in data[0].split() if data and data[0] else []:
            key = (account, folder, validity, uid.decode())
            cached = db.execute('''SELECT digest FROM category_locations
                WHERE account=? AND folder=? AND validity=? AND uid=?''', key).fetchone()
            if cached is None:
                if fetched_count >= learning["snapshotBatchSize"]:
                    db.commit()
                    logging.info("Category snapshot incomplete; continuing next run")
                    return False
                raw = fetch_raw(client, uid, config["maxMessageBytes"])
                fetched_count += 1
                digest = message_digest(raw) if raw is not None else None
                with db:
                    db.execute("INSERT INTO category_locations VALUES (?, ?, ?, ?, ?)", (*key, digest))
            else:
                digest = cached[0]
            if digest:
                current.setdefault(digest, []).append((folder, uid))
    baseline = db.execute("SELECT 1 FROM category_baselines WHERE account=?", (account,)).fetchone()
    learned = 0
    for digest, locations in current.items():
        if len(locations) != 1:
            continue  # Copies in multiple folders are ambiguous, not corrections.
        folder, uid = locations[0]
        previous = db.execute('''SELECT folder, manual, learned_class FROM category_messages
            WHERE account=? AND digest=?''', (account, digest)).fetchone()
        intent = db.execute("SELECT source, destination FROM category_intents WHERE account=? AND digest=?",
                            (account, digest)).fetchone()
        if intent and folder in intent:
            # Resolve successful or interrupted automatic moves without training.
            previous = (folder, previous[1], previous[2])
        changed = previous is not None and previous[0] != folder
        added_label = previous is None and folder != config["sourceFolder"]
        manual = bool(baseline and (changed or added_label))
        learned_class = previous[2] if previous else None
        name = learning["classes"][folder]
        if manual and learned_class != name:
            checked(client.select(quoted_folder(folder), readonly=True))
            # A folder may have been recreated since the snapshot.
            validity = client.response("UIDVALIDITY")[1]
            cached_validity = db.execute('''SELECT validity FROM category_locations
                WHERE account=? AND folder=? AND uid=? AND digest=?''',
                (account, folder, uid.decode(), digest)).fetchall()
            if not validity or (validity[0].decode(),) not in cached_validity:
                continue
            raw = fetch_raw(client, uid, config["maxMessageBytes"])
            if raw is None or message_digest(raw) != digest:
                continue  # Concurrent move/delete; retry on the next snapshot.
            train(raw, name, config)
            learned_class = name
            learned += 1
            logging.info(json.dumps({"outcome": "learned", "folder": folder}))
        with db:
            db.execute('''INSERT INTO category_messages VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(account, digest) DO UPDATE SET folder=excluded.folder,
                manual=excluded.manual, learned_class=excluded.learned_class''',
                (account, digest, folder, int(manual or bool(previous and previous[1])), learned_class))
            db.execute("DELETE FROM category_intents WHERE account=? AND digest=?", (account, digest))
    with db:
        db.execute("INSERT OR IGNORE INTO category_baselines VALUES (?)", (account,))
    logging.info("Category snapshot complete; learned %d corrections", learned)
    return True


def automatic_move(client, uid, destination, raw, db, account, learning, source=None):
    if not learning:
        checked(client.uid("MOVE", uid, quoted_folder(destination)))
        return
    digest = message_digest(raw)
    previous = db.execute("SELECT folder, manual, learned_class FROM category_messages WHERE account=? AND digest=?",
                          (account, digest)).fetchone()
    # Persist intent before the remote operation. A crash after MOVE must not
    # turn our own filing into a training example on the next snapshot.
    with db:
        db.execute('''INSERT INTO category_messages VALUES (?, ?, ?, 0, NULL)
            ON CONFLICT(account, digest) DO UPDATE SET folder=excluded.folder''',
            (account, digest, destination))
        db.execute("INSERT OR REPLACE INTO category_intents VALUES (?, ?, ?, ?)",
                   (account, digest, source, destination))
    # Keep intent on transport failure: the server may have completed MOVE.
    response = client.uid("MOVE", uid, quoted_folder(destination))
    if response[0] != "OK":
        with db:
            db.execute("DELETE FROM category_intents WHERE account=? AND digest=?", (account, digest))
            if previous:
                db.execute('''UPDATE category_messages SET folder=?, manual=?, learned_class=?
                    WHERE account=? AND digest=?''', (*previous, account, digest))
            else:
                db.execute("DELETE FROM category_messages WHERE account=? AND digest=?", (account, digest))
    checked(response)
    with db:
        db.execute("DELETE FROM category_intents WHERE account=? AND digest=?", (account, digest))


def process(client, config, db, account, score_message=scan):
    learning = config.get("learning", {}).get("enable", False)
    trained = {}
    if learning:
        initialize_learning(db)
        trained = dict(db.execute('''SELECT learned_class, COUNT(*) FROM category_messages
            WHERE account=? AND learned_class IS NOT NULL GROUP BY learned_class''', (account,)))
    source = config["sourceFolder"]
    checked(client.select(quoted_folder(source), readonly=not config["move"]))
    validity = client.response("UIDVALIDITY")[1]
    if not validity or not validity[0]:
        raise RuntimeError("Server did not supply UIDVALIDITY")
    revision = list(db.execute('''SELECT digest, learned_class FROM category_messages
        WHERE account=? AND learned_class IS NOT NULL ORDER BY digest''', (account,))) if learning else []
    fingerprint = hashlib.sha256(json.dumps([config, revision], sort_keys=True).encode()).hexdigest()
    scope = json.dumps([account, source, validity[0].decode(), fingerprint])
    if config["move"]:
        # imaplib caches the greeting capabilities before authentication.
        # mailbox.org advertises MOVE only after login, so query it again.
        capabilities = checked(client.capability())
        if b"MOVE" not in b" ".join(capabilities).upper().split():
            raise RuntimeError("Server must support UID MOVE for automatic filing")
    data = checked(client.uid("SEARCH", None, "ALL"))
    uids = data[0].split() if data and data[0] else []
    count = 0
    for uid in uids:
        if db.execute("SELECT 1 FROM processed WHERE scope = ? AND uid = ?",
                      (scope, uid.decode())).fetchone():
            continue
        if count >= config["batchSize"]:
            break
        count += 1
        metadata = checked(client.uid("FETCH", uid, "(RFC822.SIZE)"))
        sizes = [re.search(rb"RFC822.SIZE (\d+)", item)
                 for item in metadata if isinstance(item, bytes)]
        size = next((int(match[1]) for match in sizes if match), None)
        if size is None:
            continue  # Message may have been moved by another client.
        folder = None
        score = None
        outcome = "oversize"
        if size <= config["maxMessageBytes"]:
            fetched = checked(client.uid("FETCH", uid, "(BODY.PEEK[])"))
            raw = next((item[1] for item in fetched if isinstance(item, tuple)), None)
            if raw is None:
                continue
            result = score_message(raw, config["rspamdUrl"])
            score = float(result["score"]) if isinstance(result, dict) else float(result)
            message = email.message_from_bytes(raw, policy=email.policy.default)
            folder = category_for(message, score, config, result if isinstance(result, dict) else None, trained)
            outcome = "unmatched"
            correction = db.execute('''SELECT manual, folder FROM category_messages
                WHERE account=? AND digest=?''', (account, message_digest(raw))).fetchone() if learning else None
            if correction and correction[0] and correction[1] == source:
                folder = None
                outcome = "manual-inbox"
            if folder and folder.casefold() != source.casefold():
                outcome = "proposed"
                if config["move"]:
                    # The destination must already exist. Never fall back to
                    # COPY/DELETE/EXPUNGE: that risks unrelated mail.
                    automatic_move(client, uid, folder, raw, db, account, learning, source)
                    outcome = "moved"
        with db:
            db.execute("INSERT INTO processed VALUES (?, ?)", (scope, uid.decode()))
        # Reports contain only UID, category and score, never subjects or bodies.
        logging.info(json.dumps({"uid": uid.decode(), "folder": folder,
                                 "score": score, "outcome": outcome}))


def main():
    config = json.loads(Path(sys.argv[1]).read_text())
    credentials = json.loads(
        (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "imap.json").read_text()
    )
    for folder in [config["sourceFolder"], config["spamFolder"]] + [
        rule["folder"] for rule in config["rules"]
    ]:
        quoted_folder(folder)
    for rule in config["rules"]:
        if not rule["headers"]:
            raise ValueError("Category rules require at least one header condition")
        for pattern in rule["headers"].values():
            re.compile(pattern)
    # Reports are written to the system journal. State avoids repeated scans;
    # changing rules or switching from report to move mode scans messages again.
    state = Path(os.environ["STATE_DIRECTORY"]) / "processed.sqlite"
    with sqlite3.connect(state) as db:
        db.execute("CREATE TABLE IF NOT EXISTS processed (scope TEXT, uid TEXT, "
                   "PRIMARY KEY (scope, uid))")
        with imaplib.IMAP4_SSL(config["host"], config["port"],
                              ssl_context=ssl.create_default_context(), timeout=60) as client:
            checked(client.login(credentials["username"], credentials["password"]))
            account = config["host"] + ":" + credentials["username"]
            if config.get("learning", {}).get("enable"):
                if not observe_categories(client, config, db, account):
                    return
            process(client, config, db, account)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        main()
    except Exception as error:
        # IMAP exceptions can contain private server responses.
        logging.error("Mail categorization failed (%s); retrying next timer run", type(error).__name__)
        sys.exit(1)
