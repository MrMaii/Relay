"""Local fixtures. This file deliberately imports Relay only after isolating Windows profile paths."""
import os
import sys
import json
import tempfile
import uuid
import sqlite3
from datetime import datetime, timezone, timedelta
from contextlib import contextmanager, closing
from pathlib import Path
from unittest.mock import patch

@contextmanager
def sandbox(native=False):
    if os.name!='nt' or not __debug__:raise SystemExit('Run on Windows with assertions enabled')
    assert not any(n in sys.modules for n in ('desktop','library','relay','codex_sync'))
    base=Path(tempfile.gettempdir()).resolve()
    with tempfile.TemporaryDirectory(prefix='relay-fixture-',dir=base,ignore_cleanup_errors=True) as where:
        root=Path(where).resolve()
        assert root.parent==base and root.name.startswith('relay-fixture-')
        basic={k:v for k,v in os.environ.items() if k.upper() in (
            'PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE',
            'PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','SYSTEMDRIVE','PROGRAMDATA','PUBLIC','OS','ALLUSERSPROFILE')}
        for name,sub in dict(USERPROFILE='user',HOME='user',APPDATA='roaming',LOCALAPPDATA='local',
                             TEMP='temp',TMP='temp',XDG_CONFIG_HOME='config',XDG_CACHE_HOME='cache').items():
            folder=root/sub
            folder.mkdir(exist_ok=True)
            basic[name]=str(folder)
        basic.update(HTTP_PROXY='http://127.0.0.1:9',HTTPS_PROXY='http://127.0.0.1:9',ALL_PROXY='http://127.0.0.1:9',
                     NO_PROXY='127.0.0.1,localhost',GIT_CONFIG_NOSYSTEM='1',GIT_TERMINAL_PROMPT='0',CI='true')
        with patch.dict(os.environ,basic,clear=True),patch.object(tempfile,'tempdir',str(root/'temp')):
            assert Path.home()==root/'user'
            sys.dont_write_bytecode=True
            sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
            import relay
            desk=relay.desk
            desk.DATA.mkdir(parents=True,exist_ok=True)
            assert all(folder.resolve().is_relative_to(root) for folder in
                       [desk.USER,desk.DATA,desk.CONFIG,desk.SETTINGS,relay.cx.LEDGER,relay.LOG,relay.RUNTIME])
            executable=desk.codex_exe(cli=True) if native else None
            def only_cli(cli=False):
                if not native or not cli or executable.name.lower()!='codex.exe':
                    raise AssertionError('Unexpected executable request')
                return executable
            original=relay.cx.server
            @contextmanager
            def limited(profile,exe):
                assert native and exe==executable
                assert profile['home'].resolve().is_relative_to(root) and not (profile['home']/'auth.json').exists()
                with original(profile,exe) as rpc:
                    def call(method,**kwargs):
                        assert method in ['project/create','project/read','thread/resume','thread/name/set','thread/turns/list',
                            'thread/metadata/update','thread/list','thread/read','thread/archive','thread/unarchive','project/delete','project/list']
                        return rpc(method,**kwargs)
                    yield call
            everyone=[]
            with patch.object(desk,'codex_exe',only_cli),patch.object(desk,'profiles',return_value=everyone),\
                 patch.object(desk,'launch',side_effect=AssertionError('No client launch allowed')),\
                 patch.object(desk,'claude_action',side_effect=AssertionError('No Claude operation allowed')),\
                 patch.object(relay.cx,'server',limited):
                yield root,relay,everyone

def profile(root,items,label='工作室',desktop=True):
    n=str(len(items))
    home=root/('profile-'+n)/'home'
    user=home.parent/'desktop'
    for path in (home,user):path.mkdir(parents=True)
    item=dict(id='cx-'+n,kind='codex',label=label,dir=user,home=home,hidden=False,main=False,name='demo'+n)
    items.append(item)
    (home/'config.toml').write_text('[analytics]\nenabled = false\n[feedback]\nenabled = false\n',encoding='utf8')
    if desktop:
        with closing(sqlite3.connect(home/'.codex-global-state.sqlite')) as db,db:
            db.execute('CREATE TABLE settings(scope TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(scope,key))')
            db.execute("INSERT INTO settings VALUES('global','unrelated',?)",(json.dumps({'fixture':n}),))
            db.execute("INSERT INTO settings VALUES('electron-owner-atoms:demo','sidebar-collapsed-sections-v1',?)",
                       (json.dumps({'threads':True,'chats':True}),))
    return item

def message(i=0):
    dt=datetime.now(timezone.utc)-timedelta(hours=1)+timedelta(seconds=i)
    turn=str(uuid.uuid4()); prompt='图形方案·第 '+str(i)+' 次核对'
    return [dict(timestamp=(dt+timedelta(milliseconds=k)).isoformat(timespec='milliseconds').replace('+00:00','Z'),
                 type=outer,payload=value) for k,(outer,value) in enumerate([
        ('event_msg',dict(type='task_started',turn_id=turn,collaboration_mode_kind='default')),
        ('response_item',dict(type='message',role='user',content=[dict(type='input_text',text=prompt)])),
        ('event_msg',dict(type='user_message',message=prompt,images=[],local_images=[],text_elements=[])),
        ('response_item',dict(type='message',role='assistant',content=[dict(type='output_text',text='合成的第 '+str(i)+' 份回复')],phase='final_answer')),
        ('event_msg',dict(type='agent_message',message='合成的第 '+str(i)+' 份回复',phase='final_answer')),
        ('event_msg',dict(type='task_complete',turn_id=turn,last_agent_message='合成的第 '+str(i)+' 份回复'))])]

def append(file,parts):
    with file.open('a',encoding='utf8',newline='\n') as stream:
        for row in parts:stream.write(json.dumps(row,ensure_ascii=False)+'\n')

def rollout(p,cwd,i=0,sid=None,parent=None):
    dt=datetime.now(timezone.utc)-timedelta(hours=1)
    day=dt.strftime('%Y/%m/%d')
    sid=sid or str(uuid.uuid4())
    when=dt.isoformat(timespec='milliseconds').replace('+00:00','Z')
    file=p['home']/'sessions'/day/('rollout-'+dt.strftime('%Y-%m-%dT%H-%M-%S')+'-'+sid+'.jsonl')
    file.parent.mkdir(exist_ok=True,parents=True)
    payload=dict(id=sid,timestamp=when,cwd=str(cwd),originator='codex_cli_rs',cli_version='0.0.0',
                 source='cli',model_provider='openai',base_instructions=dict(text='Synthetic fixture'))
    if parent:payload['forked_from_id']=parent
    append(file,[dict(timestamp=when,type='session_meta',payload=payload),*message(i)])
    return sid,file

