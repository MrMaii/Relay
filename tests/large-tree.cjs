// Functional bounds, not a hardware-specific frame budget. Every row and every
// cross-screen link must stay reachable, even when its button is offscreen.
const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,data,calls}=await start()
  let browser
  const issues=[]
  try{
    const n=1800
    const sample=data.chats[0]
    data.chats=Array.from({length:n},(_,i)=>({...sample,id:'thread'+i,title:'图形工作区第 '+i+' 条设计记录',
      parent:i>0?'thread0':'',updated:data.stamp-i*5}))
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'})
    p.on('pageerror',e=>issues.push(e.message))
    p.setDefaultTimeout(6000)
    const frame=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const check=async()=>{
      await frame()
      const metrics=await p.evaluate(()=>{
        const area=document.querySelector('.treeScroll')
        const wires=[...document.querySelectorAll('#wires .edge[d]')]
        return [area.scrollWidth-area.clientWidth,wires.length,wires.some(w=>/NaN|Infinity/.test(w.getAttribute('d')))]
      })
      assert.ok(metrics[0]<2&&metrics[1]>0&&!metrics[2],JSON.stringify(metrics))
    }
    const node=i=>p.locator('.branchNode[data-id=thread'+i+']')
    await p.goto(url)
    await p.locator('#nav [data-id=sessions]').click()
    await p.locator('.project[data-id=light]').click()
    await node(0).waitFor()
    assert.equal(await p.locator('.mapped .num').textContent(),String(n))
    assert.ok(await p.locator('.branchNode').count()<100,'Large projects must not build every offscreen DOM subtree')
    await check()
    await node(0).focus()
    for(const [key,index] of [['End',n-1],['ArrowUp',n-2],['ArrowLeft',0],['ArrowRight',1],['Home',0]]){
      await p.keyboard.press(key)
      await check()
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.id),'thread'+index)
    }
    await p.locator('#query').focus()
    for(const [width,height] of [[420,800],[1280,720],[2560,1440]]){
      await p.setViewportSize({width,height})
      await frame()
      for(const part of [.11,.52,1,0]){
        await p.locator('.treeScroll').evaluate((el,x)=>{el.scrollTop=el.scrollHeight*x},part)
        await check()
        const ids=await p.locator('.branchNode').evaluateAll(nodes=>nodes.map(n=>n.dataset.id))
        assert.equal(new Set(ids).size,ids.length)
        assert.ok(ids.length<100)
        if(part===1)assert.ok(ids.includes('thread1799'))
        if(!part)assert.ok(ids.includes('thread0'))
      }
    }
    await p.locator('#query').fill('第 1546 条')
    await node(1546).click()
    await p.locator('#messages').waitFor()
    assert.equal(calls.filter(c=>c.op==='read').at(-1).id,'thread1546')
    assert.deepEqual(issues,[])
    console.log('PASS · large project · 1,800 sessions · first and last rows · offscreen parent · keyboard, scroll, resize, search')
  }finally{await browser?.close();server.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
