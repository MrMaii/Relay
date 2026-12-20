"""Run with Python 3.12 on Windows. Only temporary profiles are visible to Relay."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch


def check(root):
    src = Path(__file__).resolve().parents[1]
    app = root / '开发目录 with spaces' / 'Relay'
    app.mkdir(parents=True)
    for item in [*src.glob('*.py'), src / 'Relay.cmd', src / 'Relay.ico']:
        shutil.copyfile(item, app / item.name)
    for name in ('ui', 'scripts'):
        shutil.copytree(src / name, app / name)

    # Import only after replacing the desktop paths. These are module constants.
    for key in tuple(os.environ):
        if key.upper().startswith(('CLAUDE_', 'CLAUDEMULTI_', 'CODEX_', 'ANTHROPIC_', 'OPENAI_')):
            del os.environ[key]
    for key, name in dict(USERPROFILE='user', HOME='user', APPDATA='roaming',
                          LOCALAPPDATA='local', TMP='temp', TEMP='temp').items():
        folder = root / name
        folder.mkdir(exist_ok=True)
        os.environ[key] = str(folder)
    if Path.home() != root / 'user':
        raise RuntimeError('Temporary user profile was not selected')
    sys.path.insert(0, str(app))
    sys.dont_write_bytecode = True
    import relay
    desk = relay.desk
    assert relay.UI == app / 'ui'
    assert desk.USER == root / 'user' and desk.LOCAL == root / 'local'
    assert desk.OLD == desk.USER / 'ClaudeProfiles' and desk.DATA == desk.LOCAL / 'RelayDesk'
    assert desk.CLAUDE_SCRIPT == app / 'scripts' / 'ClaudeMulti.ps1'

    # Parse the bundled script without invoking its commands.
    parser = (
        '$tokens = $errors = $null; '
        '$null = [System.Management.Automation.Language.Parser]::ParseFile('
        '$env:RELAY_SCRIPT, [ref]$tokens, [ref]$errors); '
        'if ($errors.Count) { $errors; exit 1 }'
    )
    subprocess.run([desk.PS, '-NoProfile', '-NonInteractive', '-Command', parser],
                   env=dict(os.environ, RELAY_SCRIPT=str(desk.CLAUDE_SCRIPT)), check=True,
                   creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
    index = relay.ASSETS['/'].read_text('utf8')
    for asset in re.findall(r'(?:src|href)="([^"#]+)', index):
        assert relay.ASSETS['/' + asset].stat().st_size, asset
    js = relay.ASSETS['/app.js'].read_text('utf8')
    assert f"data.build!=='{relay.BUILD}'" in js
    assert 'relay.py' in (app / 'Relay.cmd').read_text('utf8')

    # No server, subprocess, active account, or lock inspection is needed.
    with patch.object(desk, 'locked', return_value=False), \
         patch.object(subprocess, 'Popen', side_effect=AssertionError('Unexpected process')), \
         patch.object(desk, 'save', side_effect=AssertionError('Unexpected write')):
        fresh = relay.api({'op': 'state'})
        assert fresh['build'] == relay.BUILD and not fresh['issues']
        assert {p['kind'] for p in fresh['accounts']} == {'claude', 'codex'}
        assert not desk.CONFIG.exists() and not desk.SETTINGS.exists()
        desk.OLD.mkdir()
        payload = {'profiles': [dict(name='1', label='示例窗口', isDefault=True, dataDir='auto')]}
        desk.CONFIG.write_text(json.dumps(payload), encoding='utf8')
        state = relay.api({'op': 'state', 'force': True})
        assert [p['label'] for p in state['accounts'] if p['kind'] == 'claude'] == ['示例窗口']
        assert not state['chats'] and not state['notes'] and not state['issues']
        for p in state['accounts']:
            assert not p['logged'] and not p['running']
            assert all(Path(p[key]).is_relative_to(root) for key in ('home', 'folder'))
        assert not relay.RUNTIME.exists() and not relay.LOG.exists()
    print(f"PASS Relay {relay.BUILD} | relocated package, assets, PowerShell, read-only state")


if __name__ == '__main__':
    if os.name != 'nt' or not __debug__:
        raise SystemExit('Use Windows Python with assertions enabled')
    with TemporaryDirectory(prefix='relay-test-') as temp:
        check(Path(temp).resolve())
