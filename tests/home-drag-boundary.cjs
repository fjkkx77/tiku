const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {open,sleep} = require('./cdp.cjs');

const original = 'computer-graphics,linux-network,aigc';
const reordered = 'linux-network,computer-graphics,aigc';
const current = `[...document.querySelectorAll('[data-fid="third"] > .folder-fold > .folder-body > .item')].map(n=>n.dataset.key).join(',')`;

async function runDragBoundary(base,ok,widths=[320,390,430,1280]) {
  for(const width of widths){
    const mobile = width<900, c = await open(width,844,1);
    try{
      if(!mobile)await c.send('Emulation.setTouchEmulationEnabled',{enabled:false});
      await c.goto(base);
      await c.ev(`(()=>{
        saveFolders([{id:'second',name:'第二学期'},{id:'third',name:'第三学期'},{id:'next',name:'下一组'}]);
        saveSubjectFolderMap({'computer-graphics':'third','linux-network':'third','aigc':'third'});
        safeSet(ORDER_KEY,['computer-graphics','linux-network','aigc']);setExpanded('third',true);render();
      })()`);
      const point=await c.ev(`(()=>{
        const elems=[...document.querySelectorAll('[data-fid="third"] > .folder-fold > .folder-body > .item')];
        elems[0].scrollIntoView({block:'center',behavior:'instant'});
        const [a,b,d]=elems.map(n=>n.getBoundingClientRect());
        return {x:a.left+a.width/2,y:a.top+a.height/2,top:a.top,bottom:d.bottom,left:elems[0].parentElement.getBoundingClientRect().left,
          inside:b.top+b.height*.55,outside:Math.min(innerHeight-3,d.bottom+96)};
      })()`);
      const touch=(type,x,y)=>c.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      const mouse=(type,x,y,extra)=>c.send('Input.dispatchMouseEvent',{type,x,y,...extra});
      async function take(y=point.y){
        if(mobile){await touch('touchStart',point.x,y);await sleep(520);}
        else{await mouse('mouseMoved',point.x,y);await mouse('mousePressed',point.x,y,{button:'left',buttons:1,clickCount:1});}
      }
      async function move(x,y){
        if(mobile)await touch('touchMove',x,y);else await mouse('mouseMoved',x,y,{buttons:1});
        await c.ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      }
      async function release(x,y){
        if(mobile)await touch('touchEnd');else await mouse('mouseReleased',x,y,{button:'left',clickCount:1});
      }
      const sample=()=>c.ev(`(()=>{
        const el=document.querySelector('.drag-lift'), r=el?.getBoundingClientRect();
        if(!r)return null;
        const cards=[...document.querySelectorAll('[data-fid="third"] > .folder-fold > .folder-body > .item')];
        const x=r.left+r.width/2;
        const hit=y=>document.elementsFromPoint(x,y).some(n=>n===el||el.contains(n));
        return {top:r.top,bottom:r.bottom,hitOutside:[r.top+8,r.top+r.height/2,r.bottom-8].some(y=>y>${point.bottom}+2&&hit(y)),
          siblingsHome:cards.slice(1).every(n=>getComputedStyle(n).transform==='none'||new DOMMatrix(getComputedStyle(n).transform).m42===0)};
      })()`);
      const pageHeight=await c.ev('document.documentElement.scrollHeight');
      await take();await move(point.x,point.inside);await move(point.x,point.outside-28);
      const near=await sample();
      await move(point.x,point.outside);await sleep(220);
      const far=await sample();
      await release(point.x,point.outside);
      const landing=await c.ev(`(()=>{
        const n=document.querySelector('.drag-landing');
        if(!n)return null;
        const keys=n.getAnimations()[0]?.effect.getKeyframes();
        if(!keys?.length)return null;
        const y=n.getBoundingClientRect().top-new DOMMatrix(getComputedStyle(n).transform).m42;
        return {start:y+new DOMMatrix(keys[0].transform).m42,clip:!!keys[0].clipPath};
      })()`);
      await sleep(680);
      const after=await c.ev(`({order:${current},saved:JSON.parse(localStorage.getItem(ORDER_KEY)).join(','),path:location.pathname})`);
      const rubber=far&&near?far.top-near.top:0;
      ok(near&&far&&!near.hitOutside&&!far.hitOutside&&far.siblingsHome&&rubber>0&&rubber<28&&after.order===original&&after.saved===original&&after.path===new URL(base).pathname,
        `${width}px 文件夹外的拖动预览被裁切、触边有阻尼、区外松手不写顺序`,{near,far,rubber,after,point});
      ok(landing?.clip&&far&&Math.abs(landing.start-far.top)<1&&await c.ev('document.documentElement.scrollHeight')===pageHeight,
        `${width}px 松手从可见位置连续回弹，页面没有被撑高`,{landing,far});

      const resetOrder=()=>c.ev(`safeSet(ORDER_KEY,${JSON.stringify(original.split(','))});render()`);
      await resetOrder();
      await take();await move(point.x,point.inside);await move(point.left-4,point.inside);
      await release(point.left-4,point.inside);await sleep(680);
      ok(await c.ev(current)===original,`${width}px 从侧边离开排序区松手会取消`);

      await resetOrder();
      await take(point.inside);await move(point.x,point.y);await move(point.x,point.top-12);
      const above=await c.ev(`(()=>{
        const el=document.querySelector('.drag-lift'),r=el?.getBoundingClientRect();
        return !!r&&r.top<${point.top}&&!document.elementsFromPoint(${point.x},${point.top}-3).some(n=>n===el||el.contains(n));
      })()`);
      await release(point.x,point.top-12);await sleep(680);
      ok(above&&await c.ev(current)===original,`${width}px 向上拖过文件夹标题时裁切预览，松手取消`);

      await resetOrder();
      await take();await move(point.x,point.inside);await move(point.x,point.outside);await move(point.x,point.inside);
      await release(point.x,point.inside);await sleep(680);
      ok(await c.ev(current)===reordered,`${width}px 从区外拖回文件夹后可正常换位`);

      if(width===1280){
        await resetOrder();
        await c.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        await take();await move(point.x,point.inside);await move(point.x,point.outside);
        const reduced=await sample();
        await release(point.x,point.outside);
        ok(reduced&&Math.abs(reduced.bottom-point.bottom)<1&&!reduced.hitOutside&&await c.ev(`!document.querySelector('.drag-landing')&&(${current})===${JSON.stringify(original)}`),
          '减少动态效果：预览停在边界，区外松手立即复位',reduced);

        await c.ev(`new Promise(resolve=>{
          const poll=()=>document.body.classList.contains('just-dragged')?requestAnimationFrame(poll):resolve();poll();
        })`);
        await c.send('Emulation.setEmulatedMedia',{features:[]});
        const pin=await c.ev(`(()=>{
          savePinned(['web-design','os']);render();window.scrollTo(0,0);
          const nodes=[...document.querySelectorAll('#list > .item.pinned')];
          const a=nodes[0].getBoundingClientRect(),b=nodes[1].getBoundingClientRect();
          return {x:a.left+a.width/2,y:a.top+a.height/2,edge:b.bottom};
        })()`);
        await mouse('mouseMoved',pin.x,pin.y);
        await mouse('mousePressed',pin.x,pin.y,{button:'left',buttons:1,clickCount:1});
        await move(pin.x,pin.edge+70);
        const pinnedBoundary=await c.ev(`(()=>{
          const el=document.querySelector('.drag-lift');
          return !!el?.classList.contains('pinned')&&!document.elementsFromPoint(${pin.x},${pin.edge}+3).some(n=>n===el||el.contains(n));
        })()`);
        await release(pin.x,pin.edge+70);await sleep(680);
        const pinnedAfter=await c.ev(`loadPinned().join(',')`);
        ok(pinnedBoundary&&pinnedAfter==='web-design,os',
          '1280px 顶层置顶的卡片也只在置顶课程区显示，拖到下面的分区松手不写入',{pin,pinnedBoundary,pinnedAfter});
      }
      if(width===390){
        const finger=(id,x,y)=>({id,x,y});
        const dispatch=(type,touchPoints)=>c.send('Input.dispatchTouchEvent',{type,touchPoints});
        const anchor=await c.ev(`(()=>{
          const keys=loadOrder().slice(0,16);
          saveFolders([{id:'long',name:'长文件夹'}]);saveSubjectFolderMap(Object.fromEntries(keys.map(k=>[k,'long'])));
          safeSet(ORDER_KEY,keys);setExpanded('long',true);render();
          const row=document.querySelectorAll('[data-fid="long"] .item')[3];
          row.scrollIntoView({block:'center',behavior:'instant'});
          const r=row.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),bottom:innerHeight-16,
            before:localStorage.getItem(ORDER_KEY)};
        })()`);
        const p0=y=>finger(0,anchor.x,y), p1=y=>finger(1,width-45,y);
        await dispatch('touchStart',[p0(anchor.y)]);await sleep(520);
        const firstScroll=await c.ev('scrollY');
        await dispatch('touchMove',[p0(anchor.bottom)]);await sleep(370);
        const edgeScroll=await c.ev('scrollY');
        await dispatch('touchMove',[p0(400)]);await sleep(90);
        await dispatch('touchStart',[p0(400),p1(650)]);
        const bothScroll=await c.ev('scrollY');
        for(const y of [610,570,530]){await dispatch('touchMove',[p0(400),p1(y)]);await sleep(25);}
        const secondScroll=await c.ev('({y:scrollY,active:drag.active()})');
        await dispatch('touchEnd',[p1(530)]);await sleep(160);
        const stillActive=await c.ev('drag.active()');
        await dispatch('touchCancel',[]);await sleep(690);
        ok(edgeScroll-firstScroll>45&&secondScroll.y-bothScroll>70&&secondScroll.active&&stillActive&&
          await c.ev(`!drag.active()&&localStorage.getItem(ORDER_KEY)===${JSON.stringify(anchor.before)}`),
          '390px 长文件夹边缘能自动滚，第二根手指能独立滚动，取消不写入', {firstScroll,edgeScroll,bothScroll,secondScroll,stillActive});
      }
      ok(!c.errors.length,`${width}px 拖动期间没有页面错误`,c.errors);
    }finally{c.close();}
  }
}

module.exports={runDragBoundary};

if(require.main===module){
  const root=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'..');
  const widths=process.argv[3]?process.argv[3].split(',').map(Number):undefined;
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.join(root,pathname==='/'?'index.html':pathname);
    const type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[path.extname(file)]||'application/octet-stream';
    fs.readFile(file,(error,data)=>{res.writeHead(error?404:200,{'Content-Type':type+'; charset=utf-8'});res.end(error?'':data);});
  });
  let fails=0;
  server.listen(0,'127.0.0.1',async()=>{
    try{await runDragBoundary('http://127.0.0.1:'+server.address().port+'/',(pass,label,data)=>{
      if(!pass)fails++;
      console.log((pass?'PASS ':'FAIL ')+label+(pass||!data?'':' '+JSON.stringify(data)));
    },widths);}catch(error){console.error(error);fails++;}
    server.close();process.exit(fails?1:0);
  });
}
