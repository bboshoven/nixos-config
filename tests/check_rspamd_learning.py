"""Isolated integration check: python check_rspamd_learning.py CONFIG RSPAMD REDIS.

CONFIG is the generated /etc/rspamd tree. RSPAMD and REDIS are executable paths.
Uses only synthetic mail, temporary databases, and local ports 18333/18334/18380.
"""
import importlib.util, json, pathlib, shutil, socket, subprocess, sys, tempfile, time, urllib.request
source_config, rspamd_binary, redis_binary = sys.argv[1:]
for port in (18333, 18334, 18380):
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', port))  # Refuse to touch an existing service.
spec = importlib.util.spec_from_file_location('categorizer', pathlib.Path(__file__).parents[1] / 'modules/system/mail-categorizer.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
root = pathlib.Path(tempfile.mkdtemp(prefix='rspamd-category-integration-'))
config = root / 'etc'
shutil.copytree(source_config, config)
main = config / 'rspamd.conf'
main.chmod(0o600)
(config / "local.d/redis.conf").chmod(0o600)
(config / "local.d/statistic.conf").chmod(0o600)
main.write_text(main.read_text().replace('11333', '18333').replace('11334', '18334').replace('type = \"syslog\";', 'type = \"file\"; filename = \"' + str(root / 'rspamd.log') + '\"; level = \"debug\"; debug_modules = [\"bayes\"];'))
(config / 'local.d/redis.conf').write_text('servers = "127.0.0.1:18380";\n')
statistic = config / 'local.d/statistic.conf'
statistic.write_text(statistic.read_text().replace('min_learns = 20;', 'min_learns = 1;'))
(root / 'db').mkdir()
log = (root / 'test.log').open('w')
processes = []
try:
    processes.append(subprocess.Popen([redis_binary, '--bind', '127.0.0.1', '--port', '18380', '--save', '', '--appendonly', 'no', '--dir', str(root)], stdout=log, stderr=log))
    processes.append(subprocess.Popen([rspamd_binary, '--var=LOCAL_CONFDIR='+str(config), '--var=DBDIR='+str(root/'db'), '--var=RUNDIR='+str(root), '-c', str(main), '-f'], stdout=log, stderr=log))
    for attempt in range(60):
        try:
            with urllib.request.urlopen('http://127.0.0.1:18334/ping', timeout=1) as response:
                break
        except Exception:
            if any(process.poll() is not None for process in processes):
                raise RuntimeError('Integration daemon exited')
            time.sleep(0.2)
    else:
        raise TimeoutError('Integration daemon did not become ready')
    settings = {'learning': {'controllerUrl':'http://127.0.0.1:18334'}}
    newsletter = b'From: editor@example.net\r\nTo: reader@example.net\r\nSubject: Community newsletter\r\nMessage-ID: <category-test-one@example.net>\r\n\r\n' + b'Community editorial reading articles newsletter stories magazine readers publication weekly digest. ' * 12
    promotion = b'From: shop@example.net\r\nTo: customer@example.net\r\nSubject: Shop sale\r\nMessage-ID: <category-test-two@example.net>\r\n\r\n' + b'Exclusive discount bargain purchase shopping sale prices coupon savings checkout products store. ' * 12
    module.train_category(newsletter, 'newsletters', settings)
    module.train_category(promotion, 'promotions', settings)
    module.train_category(newsletter, 'newsletters', settings)
    def check(raw):
        result = module.scan(raw, 'http://127.0.0.1:18333/checkv2')
        return {key: value for key, value in result.get('symbols', {}).items() if key.startswith('MAIL_CATEGORY_')}
    first = check(newsletter)
    print('Newsletter prediction:', json.dumps(first))
    assert 'MAIL_CATEGORY_NEWSLETTERS' in first
    assert first['MAIL_CATEGORY_NEWSLETTERS']['score'] == 0
    module.train_category(newsletter, 'promotions', settings)
    time.sleep(0.5)
    second = check(newsletter)
    print('Corrected prediction:', json.dumps(second))
    assert 'MAIL_CATEGORY_PROMOTIONS' in second
    assert second['MAIL_CATEGORY_PROMOTIONS']['score'] == 0
    print('Isolated Rspamd learning, duplicate training, correction, and zero spam-score contribution passed.')
except Exception:
    print('Integration log:', root / 'test.log')
    raise
finally:
    for process in reversed(processes):
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
    log.close()
