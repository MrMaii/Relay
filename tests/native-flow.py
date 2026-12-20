"""Browser → Relay service → actual native index, in disposable profiles only."""
from pathlib import Path
from http.server import ThreadingHTTPServer
from threading import Thread
from fixtures import sandbox, profile, rollout
import os
import runpy
import secrets
import subprocess
import json
import sys
import time

HERE=Path(__file__).resolve().parent
SAMPLE=runpy.run_path(str(HERE/'native-exchange.py'))

def run(root,app,items,node):
    cx,desk=app.cx,app.desk
    a,la=SAMPLE['claude'](root,items)
    x=profile(root,items,'开发组')
    b,lb=SAMPLE['claude'](root,items)
    a['label']='创意组'
    b['label']='编辑组'
    y=profile(root,items,'不参与')
    path=root/'光学实验室'
    path.mkdir()
    pick,_,_=SAMPLE['seed'](a,la,path,'折射实验','请查看光源角度')
    skip,_,_=SAMPLE['seed'](a,la,path,'另一条会话','单选时不传')
    native=root/'工作图纸'
    native.mkdir()
    with cx.server(x,desk.codex_exe(cli=True)) as rpc:
        pid=rpc('project/create',name='工作图纸',roots=[dict(path=str(native))],
                idempotencyKey=SAMPLE['identifier'](),metadata={})['project']['id']
        sid,roll=rollout(x,native,37)
        cx.index(rpc,sid,roll,'机械制图',lambda:cx.set_project(rpc,x,sid,pid),register=True)
    baseline=roll.read_bytes()
    with ThreadingHTTPServer(('127.0.0.1',0),app.Handler) as server:
        server.token=secrets.token_urlsafe(32)
        server.host=f'127.0.0.1:{server.server_port}'
        server.last=time.monotonic()
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            env=node
            params=dict(url='http://'+server.host+'/#'+server.token,
                        a=a['id'],b=b['id'],x=x['id'],y=y['id'])
            subprocess.run(['node',str(HERE/'bridge.cjs')],env=env,cwd=HERE.parent,check=True,
                           input=json.dumps(params).encode(),timeout=125,creationflags=desk.NO_WINDOW)
        finally:
            server.shutdown()
            thread.join()
    # The final union was undone via the UI. The first two object transfers
    # must still be in place. Check evidence independently of the web page.
    db=cx.metadata(x)
    assert db[pick]['project_id'] and db[skip]['archived'] and not db[sid]['archived']
    assert cx.catalog(x['home'])[db[pick]['project_id']]['roots']==[str(path)]
    assert {json.loads(f.read_bytes())['cliSessionId'] for f in lb.glob('*.json')}=={sid}
    assert {json.loads(f.read_bytes())['cliSessionId'] for f in la.glob('*.json')}=={pick,skip}
    assert not cx.metadata(y) and roll.read_bytes()==baseline
    assert not any(p['home'].joinpath('auth.json').exists() for p in items)
    print('PASS · native state after UI union undo keeps both prior object transfers and original projects')

if __name__=='__main__':
    assert sys.argv[1:]==['--native']
    # Playwright creates its own temporary Edge profile. Keep its Windows
    # shell directories valid, while Relay and all native I/O remain isolated.
    node={k:v for k,v in os.environ.items() if k.upper() in (
        'PATH','NODE_PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','NUMBER_OF_PROCESSORS',
        'USERPROFILE','USERDOMAIN','USERNAME','APPDATA','LOCALAPPDATA','TEMP','TMP','PROGRAMDATA',
        'PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','SYSTEMDRIVE','PUBLIC','OS','ALLUSERSPROFILE')}
    with sandbox(native=True) as env:run(*env,node)
