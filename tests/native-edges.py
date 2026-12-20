"""Revalidate the selection at write time, then exercise desktop repair and append/undo."""
import sys
import uuid
from pathlib import Path

from fixtures import sandbox, profile, rollout, message, append


def run(root,relay,items):
    cx=relay.cx
    cli=relay.desk.codex_exe(cli=True)
    side=cx.links_ui
    src=profile(root,items,'来源')
    dst=profile(root,items,'接收')
    names='草稿','正式项目'
    tree=root/'本地项目'
    tree.mkdir()
    def request(op,**args):
        return relay.api(dict(op=op,**args))
    def view(op='projectPreview',**kw):
        return request(op,source=src['id'],target=dst['id'],**kw)
    def group(preview):
        return next(g for g in preview['projects'] if g['name']==names[1])
    def apply(preview):
        token=preview['token']
        assert request('projectBegin',token=token,selected=[group(preview)['id']])['total']==1
        return request('projectStep',token=token,remaining=1)
    def copy(row):
        return view('codexSync',batch=str(uuid.uuid4()),selection={row['id']:row['stamp']})
    def undo():
        found=request('codexPreview',target=dst['id'],undoOnly=True)
        return request('codexUndo',target=dst['id'],batch=found['last'])
    def turns(account):
        with cx.server(account,cli) as rpc:
            return rpc('thread/turns/list',threadId=sid,limit=10)['data']

    with cx.server(src,cli) as rpc:
        first,second=[rpc('project/create',name=name,roots=[dict(path=str(tree))],
                      idempotencyKey=str(uuid.uuid4()),metadata={})['project']['id'] for name in names]
        sid,file=rollout(src,tree,5)
        cx.index(rpc,sid,file,'合成对话',lambda:cx.set_project(rpc,src,sid,first),register=True)
    before=view('codexPreview')['rows'][0]
    assert before['status']=='新增'
    with cx.server(src,cli) as rpc:
        rpc('thread/metadata/update',threadId=sid,projectId=second)
    assert cx.metadata(src)[sid]['project_id']==second
    result=copy(before)
    assert result['done']==0 and result['failed'] and not cx.metadata(dst) and not cx.catalog(dst['home']),result
    now=view('codexPreview')['rows'][0]
    assert now['stamp']!=before['stamp']
    assert copy(now)['done']==1
    pid=cx.metadata(dst)[sid]['project_id']
    assert cx.catalog(dst['home'])[pid]['name']==names[1]
    assert side.read(dst['home'])[side.ASSIGN][sid]['projectId']==pid
    print('PASS · single selection revalidated after move · stale plan rejected · no stray project')

    with side.edit(dst['home']) as f:f[side.ORDER].remove(pid)
    repair=view()
    assert group(repair)['attach']==1,group(repair)
    fixed=apply(repair)
    assert fixed['done']==0 and fixed['extras']==1 and fixed['reports'][0]['ok'],fixed
    assert side.read(dst['home'])[side.ORDER]==[pid]
    assert not group(view())['attach']
    with side.edit(dst['home']) as f:
        f[side.ASSIGN].pop(sid)
        f[side.LOOSE].append(sid)
    independent=group(view())
    assert independent['issues'] and not independent['attach'],independent
    with side.edit(dst['home']) as f:
        f[side.LOOSE].remove(sid)
        f[side.HOSTS][sid]='remote-demo'
    remote=group(view())
    assert remote['issues'] and not remote['attach']
    with side.edit(dst['home']) as f:f[side.HOSTS][sid]='local'
    assert apply(view())['reports'][0]['ok']
    print('PASS · missing order repaired · independent and remote overrides stay protected')

    incoming=Path(cx.metadata(dst)[sid]['rollout_path'])
    base=cx.checksum(incoming)
    assert len(turns(dst))==1
    append(file,message(11))
    current=view('codexPreview')['rows'][0]
    assert current['status']=='追加进度',current
    change=view()
    assert group(change)['copy']==1,group(change)
    done=apply(change)
    assert done['done']==1 and not done['errors'],done
    after=turns(dst)
    assert len(after)==2,('Target turns',len(after))
    assert cx.metadata(dst)[sid]['project_id']==pid
    undo()
    assert cx.checksum(incoming)==base and len(turns(dst))==1
    assert side.read(dst['home'])[side.ASSIGN][sid]['projectId']==pid
    assert cx.metadata(dst)[sid]['project_id']==pid
    print('PASS · progress appended and verified · undo restored the exact file and original turns')
    updated=apply(view())
    assert updated['done']==1 and len(turns(dst))==2
    append(incoming,message(20))
    protected=cx.checksum(incoming)
    assert group(view())['copy']==0
    undo()
    assert cx.checksum(incoming)==protected and not cx.metadata(dst)[sid]['archived']
    append(file,message(25))
    clash=group(view())
    assert clash['issues'] and not clash['copy']
    assert not any((a['home']/'auth.json').exists() for a in items)
    print('PASS · target changes protected on undo · divergent histories never overwritten')


if __name__=='__main__':
    if sys.argv[1:]!=['--native']:raise SystemExit('Use --native to run the local app-server in temporary test directories.')
    with sandbox(native=True) as paths:run(*paths)
