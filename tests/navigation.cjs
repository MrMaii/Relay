// View state belongs to a tab in this window only. An explicit destination
// (e.g. All Sessions) must not accidentally inherit another tab's filter.
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,data,calls}=await start()
  let browser
  const problems=[]
  try{
    const sample=data.chats[0]
    data.chats=Array.from({length:270},(_,i)=>({...sample,id:'r'+i,title:'界面图形 · '+i,updated:data.stamp-i*200}))
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1340,height:790},locale:'zh-CN'})
    p.on('pageerror',e=>problems.push(e.message))
    p.setDefaultTimeout(6500)
    const click=(action,id,scope='')=>p.locator(scope+' [data-action="'+action+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
    const nav=to=>click('nav',to,'#nav')
    const check=(ok,why)=>{if(!ok)problems.push(why)}
    const input=p.locator('#query')
    await p.goto(url)
    await p.keyboard.press('Escape')
    await p.locator('body:not(.priming) .channel').first().waitFor()
    await nav('accounts')
    await click('filter','claude')
    await input.fill('编辑')
    await nav('sessions')
    await click('project','light')
    await input.fill('界面')
    const scroll=p.locator('.treeScroll')
    await scroll.evaluate(s=>{s.scrollTop=4200})
    await nav('memory')
    await click('category','project')
    const path=await p.locator('.vaultPath').innerText()
    await nav('sync')
    if(!await p.locator('#fromId').count())await click('syncMode','object')
    await click('swap')
    const before=await p.locator('#fromId').inputValue()
    await nav('accounts')
    check(await input.inputValue()==='编辑'&&await p.locator('.profile').count()===1,'账号搜索丢失')
    await nav('sessions')
    check(await input.inputValue()==='界面','会话查询丢失')
    check(await p.locator('.project.on').getAttribute('data-id')==='light','项目选择丢失')
    check(Math.abs(await scroll.evaluate(s=>s.scrollTop)-4200)<3,'关系图滚动位置丢失')
    await nav('sessions')
    check(await input.inputValue()==='界面','重复点击当前页清空了工作区')
    await nav('memory')
    check(await p.locator('.vaultPath').innerText()===path,'记忆库目录丢失')
    await nav('sync')
    check(await p.locator('#fromId').inputValue()===before,'已选同步方向丢失')
    await click('nav','sessions','#footer')
    check(!await input.inputValue()&&await p.locator('.project.on').getAttribute('data-id')==='','全部会话没有清除筛选')
    await p.evaluate(()=>{
      for(const page of ['sync','home','memory','accounts','sessions','memory','sync','accounts']){
        document.querySelector('#nav [data-id='+page+']').click()
      }
    })
    await p.waitForTimeout(670)
    check(await p.locator('body').getAttribute('data-page')==='accounts','最后一次切换未生效')
    check(await p.locator('.leaving,.sceneFade').count()===0,'切页后仍有重影图层')
    check(await p.locator('#nav [aria-current=page]').getAttribute('data-id')==='accounts','导航指示错位')
    // A transparent parent can still hide a pill or a hover plate on a child or pseudo-element.
    const clearTop=async state=>{
      const frames=await p.evaluate(()=>{
        const nodes=[...document.querySelectorAll('header,#nav,header button,header kbd')].filter(x=>x.offsetWidth)
        const framed=s=>s.backgroundImage!=='none'||s.backgroundColor!=='rgba(0, 0, 0, 0)'||
          s.boxShadow!=='none'||[s.borderLeftWidth,s.borderRightWidth,s.borderTopWidth,s.borderBottomWidth].some(parseFloat)
        const found=nodes.filter(el=>framed(getComputedStyle(el))).map(el=>el.dataset.id||el.dataset.action||el.localName)
        for(const el of nodes)for(const part of ['::before','::after']){
          const s=getComputedStyle(el,part)
          if(s.content!=='none'&&framed(s)&&parseFloat(s.height)>10)found.push((el.id||el.localName)+part)
        }
        return found
      })
      check(!frames.length,state+' 顶栏仍有底板或描边 '+frames.join(', '))
    }
    await p.locator('#nav [data-id=memory]').hover()
    await p.waitForTimeout(240)
    await clearTop('悬停')
    await p.locator('header .search').hover()
    await p.waitForTimeout(240)
    await clearTop('搜索')
    await nav('sessions')
    await clearTop('切页')
    await p.setViewportSize({width:390,height:810})
    await nav('memory')
    await p.waitForTimeout(460)
    await clearTop('窄屏')
    check(calls.length===0,'切页不应修改后台数据')
    assert.deepEqual(problems,[])
    console.log('PASS · 标签页工作位置 · 目录与搜索 · 同步方向 · 快捷入口 · 快速反向切页 · 无框顶栏')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
