// Large branches and parent conversations older than the first page of results.
const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
 const {data,server,url,calls}=await start()
 const issues=[]
 let browser
 try{
   const sample={...data.chats[0]}
   const title='验证两端历史保持项目分组并测试超长标题在分支结构中的可读性'
   data.chats=Array.from({length:91},(_,i)=>({...sample,id:'case'+i,title:title+' '+i,updated:sample.updated-i*10,
      parent:i<8?'case'+(i+1):i===8?'case89':i>=9&&i<14?'case3':undefined}))
   browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
   const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'})
   p.on('pageerror',e=>issues.push(e.message))
   p.setDefaultTimeout(5000)
   const click=(op,id)=>p.locator('[data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
   const node=id=>p.locator('.branchNode[data-id="'+id+'"]')
   await p.goto(url)
   await p.waitForSelector('body:not(.starting) .channel')
   await click('nav','sessions')
   if(await node('case8').getAttribute('data-parent')!=='case89')issues.push('The first page lost the oldest parent')
   await click('project','light')
   for(const [width,height] of [[1440,900],[1024,640],[780,630],[420,800],[1760,960]]){
     await p.setViewportSize({width,height})
     await p.waitForTimeout(200)
     const report=await p.evaluate(()=>{
       const scroll=document.querySelector('.treeScroll')
       const nodes=[...document.querySelectorAll('.branchNode')]
       const fits=scroll.scrollWidth<=scroll.clientWidth+1
       let collisions=0
       const rects=nodes.map(n=>[n.offsetLeft,n.offsetTop,n.offsetWidth,n.offsetHeight])
       for(const [i,[x,y,w,h]] of rects.entries()){
         if(rects.slice(i+1).some(([l,t,a,b])=>l<x+w&&l+a>x&&t<y+h&&t+b>y))collisions++
       }
       const wires=[...document.querySelectorAll('#wires path.edge[d]')]
       const invalid=wires.some(e=>/NaN|Infinity/.test(e.getAttribute('d')))
       // A fresh render and every responsive layout use continuous curves,
       // including the narrower branch that folds into the last column.
       const smooth=wires.every(e=>{
         const d=e.getAttribute('d')
         const a=e.getPointAtLength(0),b=e.getPointAtLength(e.getTotalLength())
         return Math.abs(b.y-a.y)<1||/[CQ]/.test(d)
       })
       const menu=document.querySelector('#nav')
       const levels=[...menu.children].map(b=>b.offsetTop)
       const arc=levels[2]<Math.min(levels[0],levels[4])&&getComputedStyle(menu).boxShadow==='none'
       return {smooth,arc,fits,gap:scroll.scrollWidth-scroll.clientWidth,collisions,count:nodes.length,invalid,wires:wires.length}
     })
     if(!report.arc||!report.smooth||!report.fits||report.collisions||report.count!==91||report.invalid||report.wires<1)issues.push([width,report])
   }
   await node('case7').focus()
   await p.keyboard.press('ArrowLeft')
   if(!await node('case8').evaluate(el=>el===document.activeElement))issues.push('ArrowLeft missed the parent')
   await p.keyboard.press('ArrowRight')
   if(!await node('case7').evaluate(el=>el===document.activeElement))issues.push('ArrowRight missed the first child')
   await node('case0').click()
   await p.locator('#messages').waitFor()
   assert.equal(calls.filter(r=>r.op==='read').at(-1).id,'case0')
   assert.deepEqual(issues,[])
   console.log('PASS · 91 sessions · curved wires & navigation · 10 levels · parent beyond first page · 5 sizes · keyboard links · real hit test')
 }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
