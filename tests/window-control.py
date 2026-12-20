"""Window exit tests. All OS targets and launcher actions are test doubles."""
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock,patch
import json

from fixtures import profile,sandbox


with sandbox() as (root,app,items):
    one=profile(root,items,'工作空间 A')
    two=profile(root,items,'工作空间 B')
    app.LIB=object()
    w=app.windows
    # Narrow the matching rules without querying any real process.
    appx=r'C:\Program Files\WindowsApps\OpenAI.Codex_9.0.0_x64__demo\app\Codex.exe'
    cc=r'C:\Program Files\WindowsApps\Claude_demo\app\Claude.exe'
    stamp=9876543210
    state=SimpleNamespace(started=SimpleNamespace(dwHighDateTime=stamp>>32,dwLowDateTime=stamp&0xffffffff))
    def row(exe,args):
        return dict(ProcessId=111,Created=stamp,ExecutablePath=exe,CommandLine='"'+exe+'" '+args)
    match=row(appx,'"--user-data-dir='+str(one['dir'])+'"')
    assert w.matches(match,one) and not w.matches(match,two)
    assert not w.matches(row(appx,'--user-data-dir="'+str(one['dir'])+'" --type=renderer'),one)
    assert not w.matches(row(appx,''),one)
    assert w.matches(row(appx,''),dict(one,main=True))
    assert w.matches(row(cc,'--user-data-dir "'+str(one['dir'])+'"'),dict(one,kind='claude'))
    assert not w.matches(row(cc,'--user-data-dir "'+str(one['dir'])+'"'),one)
    def call(op='closeWindow',**extra):
        return app.api(dict(op=op,id=one['id'],**extra))
    fake=Mock()
    fake.PostMessageW.return_value=True
    signaled={'quit':False}
    def quit(*args):
        signaled['quit']=True
    def fail(fn,includes):
        try:fn()
        except ValueError as exc:assert includes in str(exc),exc
        else:raise AssertionError('Request should have been declined')
    with patch.object(w,'user',fake),patch.object(w.time,'sleep'),\
         patch.object(w.desk,'run_ps',return_value=json.dumps([match])) as read,\
         patch.object(w.quit_app,'watch',return_value=nullcontext((object(),state))),\
         patch.object(w.quit_app,'ended',side_effect=lambda *args:signaled['quit']),\
         patch.object(w.quit_app,'request_exit',side_effect=quit) as shutdown,\
         patch.object(w,'visible',return_value=([],False)) as visible,\
         patch.object(w,'owner',return_value=111) as owner,\
         patch.object(app.cx,'in_progress',return_value=set()) as active,\
         patch.object(w.desk,'locked',return_value=False) as lock,\
         patch.object(app,'launch',return_value=('已重启',[])) as restart:
        read.return_value=json.dumps([match,match])
        fail(call,'多个实例')
        read.return_value=json.dumps([dict(match,Created=stamp-1000)])
        fail(call,'实例已变化')
        read.return_value=json.dumps([match])
        visible.return_value=([(101,111)],True)
        held=call()
        assert held.get('warning') and '提示' in held['details'],held
        fake.PostMessageW.assert_not_called()
        shutdown.assert_not_called()
        visible.return_value=([],False)
        active.return_value={'first'}
        check=call('windowOnly')
        assert check.get('confirm') and '1 个' in check['details']
        active.return_value={'second'}
        changed=call('windowOnly',allowInterrupt=True,review=check['review'])
        assert changed.get('confirm') and changed['review']!=check['review']
        visible.side_effect=[([(101,111),(102,111)],False),([],False),([],False)]
        result=call('windowOnly',allowInterrupt=True,review=changed['review'])
        assert '后台' in result['details'] and not result.get('warning')
        assert [c.args for c in fake.PostMessageW.call_args_list]==[(101,16,0,0),(102,16,0,0)]
        shutdown.assert_not_called()
        visible.side_effect=None
        active.return_value=set()
        shutdown.side_effect=lambda *_:None
        held=call('restart')
        assert held.get('warning') and '未重启' in held['details'],held
        restart.assert_not_called()
        shutdown.side_effect=quit
        lock.return_value=True
        held=call('restart')
        assert held.get('warning') and '仍被占用' in held['details'],held
        restart.assert_not_called()
        signaled['quit']=False
        lock.return_value=False
        assert call('restart')['details']=='已重启'
        restart.assert_called_once_with(items,[one])
        signaled['quit']=False
        visible.return_value=([(103,111)],False)
        owner.return_value=222
        fail(call,'状态已变化')
        assert fake.PostMessageW.call_count==2
        visible.return_value=([],False)
        assert '完全退出' in call()['details']
        shutdown.assert_called()
        print('PASS · profile match, recycled instances, blocking prompt, active work, multiple windows, tray, restart and lock')
