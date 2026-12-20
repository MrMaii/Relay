"""Launch the isolated test suites without starting the user's Relay instance."""
from pathlib import Path
import argparse
import json
import os
import subprocess
import sys
import time

HERE=Path(__file__).resolve().parent
BASE=HERE.parent
LOCAL=('poll','portable','service','window-control','pages','native-window --fixture','claude --fixture')
PROVIDER=('native-sync --native','native-upgrade --native','native-edges --native','native-unify --native','native-exchange --native')
UI=('smoke','boot','handoff','gestures','exit','resilience','layout','navigation','races','activity',
    'updates','accounts','finder','tree','large-tree','atlas','library','sync-page','scope','stop',
    'destinations','recovery','reports','workflows')

def commands(args):
    if args.only!='ui':
        for item in LOCAL+(PROVIDER if args.native else ()):
            name,*opts=item.split()
            yield [sys.executable,'-B','-X','utf8',str(HERE/(name+'.py')),*opts]
    if args.only!='local':
        if args.native:
            yield [sys.executable,'-B','-X','utf8',str(HERE/'native-flow.py'),'--native']
        for item in UI:
            yield ['node',str(HERE/(item+'.cjs'))]

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native',action='store_true',help='Test local Codex CLI with temporary profiles and no login')
    parser.add_argument('--only',choices=['ui','local'],help='Only browser tests or only Windows/Python tests')
    parser.add_argument('--report',type=Path,help='Optional JSON results file')
    args=parser.parse_args()
    if args.only=='ui' and args.native:
        parser.error('--native requires local tests')
    if os.name!='nt' or not __debug__:
        raise SystemExit('Use Windows Python with assertions enabled')
    env={k:v for k,v in os.environ.items() if k not in ('PYTHONOPTIMIZE','PYTHONSTARTUP','PYTHONHOME','PYTHONPATH')}
    jobs=list(commands(args))
    results=[]
    for n,cmd in enumerate(jobs,1):
        name=next(Path(p).name for p in cmd if p.endswith(('.cjs','.py')))
        start=time.monotonic()
        print(f'\n[{n:02}/{len(jobs)}] {name}',flush=True)
        try:
            rc=subprocess.run(cmd,cwd=BASE,env=env,check=False).returncode
        except FileNotFoundError as exc:
            raise SystemExit(str(exc)) from exc
        results.append(dict(test=name,ok=not rc,seconds=round(time.monotonic()-start,2)))
        if args.report:
            args.report.write_text(json.dumps(results,indent=2)+'\n',encoding='utf8')
    failed=[r['test'] for r in results if not r['ok']]
    print(f'\nPassed {len(results)-len(failed)} of {len(results)}',flush=True)
    if failed:
        raise SystemExit('Failed '+', '.join(failed))

if __name__=='__main__':
    main()
