"""Synthetic local state benchmark and conditional read regression checks."""
import json, time, statistics
from fixtures import sandbox, profile

with sandbox() as (root,relay,items):
    p=profile(root,items)
    state=lambda **req:relay.api(dict(op='state',**req))
    state()
    for n in range(6200):
        relay.LIB.chats[str(n)]=dict(id='c'+str(n),account=p['id'],title='工业设计与使用手册 · 版本 '+str(n),project='R',updated=1000+n,kind='codex')
        relay.LIB.notes[str(n)]=dict(id='n'+str(n),project='R',name='文档'+str(n)+'.md',path='demo/project/subfolder/文档'+str(n)+'.md',origin='项目记忆',updated=n)
    relay.desk.save(relay.LOG,[dict(title='历史记录',info='工程模型交付\n'*60,time=i) for i in range(100)])
    data=state()
    def packed(obj):
        return json.dumps(obj,ensure_ascii=False).encode()
    token=data.get('revision','')
    before=len(packed(data))
    times=[]
    for i in range(10):
        start=time.perf_counter()
        reply=state(ifRevision=token)
        after=len(packed(reply))
        times.append((time.perf_counter()-start)*1000)
    print('Snapshot',before,'B · poll',after,'B · median %.1f ms'%statistics.median(times))
    assert after<before*.01 and reply['partial'] and token
    assert set(reply).isdisjoint(('chats','notes','projects','workspaces','events'))
    assert 'events' not in data
    assert len(relay.api({'op':'journal'}))==100
    p['label']='新名称'
    assert state(ifRevision=token)['accounts'][0]['label']=='新名称'
    other=state(ifRevision='different')
    assert 'chats' in other and not other.get('partial')
    forced=state(force=True,ifRevision=token)
    assert forced['revision']!=token and 'notes' in forced
    assert not state(ifRevision=token).get('partial')
    token=forced['revision']
    relay.INDEXED=0
    assert not state(ifRevision=token).get('partial')
    print('PASS · conditional snapshot · stale/forced/invalidated indexes · journal on demand · live names')
