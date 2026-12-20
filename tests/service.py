"""Verify the release entry point against a temporary Windows profile."""
import http.client
import json
import shutil
from pathlib import Path
import subprocess
import sys
import time
from fixtures import sandbox

def run():
    with sandbox() as (root, relay, items):
        pythonw=Path(sys.executable).with_name('pythonw.exe')
        script=Path(relay.__file__).resolve()
        assert pythonw.is_file() and script.name=='relay.py'
        assert relay.RUNTIME.is_relative_to(root) and not relay.RUNTIME.exists()
        # --serve skips opening the real user's browser. Same interpreter,
        # flags, working directory and entry script as the desktop launcher.
        args=[str(pythonw),'-B','-X','utf8',str(script),'--serve']
        child=subprocess.Popen(args,cwd=script.parent,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            until=time.monotonic()+20
            while not relay.RUNTIME.exists() and time.monotonic()<until:
                assert child.poll() is None,'Local service quit before opening a port'
                time.sleep(.05)
            info=json.loads(relay.RUNTIME.read_bytes())
            assert info['pid']==child.pid
            host=f"127.0.0.1:{info['port']}"
            def call(path,body=None):
                conn=http.client.HTTPConnection(host,timeout=12)
                try:
                    headers={'Origin':'http://'+host,'X-Relay':info['token'],'Content-Type':'application/json'}
                    conn.request('GET' if body is None else 'POST',path,
                                 json.dumps(body) if body else None,headers=headers)
                    result=conn.getresponse()
                    assert result.status==200,(path,result.status)
                    return result.read()
                finally:
                    conn.close()
            assert json.loads(call('/ping'))['build']==relay.BUILD
            for name in ['/','/app.js','/surfaces.css','/finder.js','/catalog.js','/core.js','/motion.js']:
                assert call(name)==relay.ASSETS[name].read_bytes(),name
            stream=[json.loads(s) for s in call('/api',{'op':'state','startup':True}).splitlines()]
            snapshot=stream[-1]['state']
            assert snapshot['build']==relay.BUILD and not snapshot['issues']
            assert snapshot['chats']==[] and snapshot['notes']==[]
            assert json.loads(call('/api',dict(op='state',ifRevision=snapshot['revision'])))['partial']
            assert json.loads(call('/api',dict(op='journal')))==[]
            # Calling this same build again must attach, not spawn a second server.
            subprocess.run(args,cwd=script.parent,creationflags=subprocess.CREATE_NO_WINDOW,check=True,timeout=12)
            assert json.loads(relay.RUNTIME.read_bytes())['pid']==child.pid
            assert not relay.desk.CONFIG.exists() and not relay.desk.SETTINGS.exists()
            # A moved copy of the same build cannot hijack the project link.
            scratch=root/'another copy'
            scratch.mkdir()
            for file in script.parent.glob('*.py'):
                shutil.copyfile(file,scratch/file.name)
            shutil.copytree(relay.UI,scratch/'ui')
            second=[*args[:-2],str(scratch/'relay.py'),'--serve']
            other=subprocess.Popen(second,cwd=scratch,creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                until=time.monotonic()+10
                found=False
                while time.monotonic()<until:
                    assert other.poll() is None,'Another folder attached to this server'
                    files=relay.desk.DATA.glob('runtime*.json')
                    if any(json.loads(f.read_bytes()).get('pid')==other.pid for f in files):
                        found=True
                        break
                    time.sleep(.06)
                assert found
                subprocess.run(args,cwd=script.parent,creationflags=subprocess.CREATE_NO_WINDOW,check=True,timeout=10)
                assert json.loads(relay.RUNTIME.read_bytes())['pid']==child.pid
            finally:
                if other.poll() is None:other.terminate()
                other.wait(timeout=10)
            # Two clicks arriving before either has published its endpoint.
            child.terminate()
            child.wait(timeout=10)
            starts=[]
            try:
                for _ in range(3):
                    starts.append(subprocess.Popen(args,cwd=script.parent,creationflags=subprocess.CREATE_NO_WINDOW))
                until=time.monotonic()+12
                while time.monotonic()<until and sum(p.poll() is None for p in starts)>1:
                    time.sleep(.1)
                survivors=[p.pid for p in starts if p.poll() is None]
                assert survivors==[json.loads(relay.RUNTIME.read_bytes())['pid']],survivors
                assert all(p.returncode in (None,0) for p in starts)
            finally:
                for started in starts:
                    if started.poll() is None:started.terminate()
                    started.wait(timeout=10)
            print('PASS',relay.BUILD,'· pythonw startup · current assets · empty local profile · attach same server · isolate same build in another folder · repeated click')
        finally:
            if child.poll() is None:
                child.terminate()
            child.wait(timeout=10)

if __name__=='__main__':
    run()
