// The sandbox frame has an opaque origin. Only the fixed bridge runs in the frame.
// Generated source is data until it reaches the disposable, network-disabled Worker.
import {inkPen} from "./inkpen.js";
function runtime(makePen){
  const canvas=new OffscreenCanvas(1000,620);
  const ctx=canvas.getContext("2d");
  let discovery,draw,s,ink,t=0,first=true,paper,recording,testing=false;
  self.onmessage=({data})=>{
    try {
      if(data.scene){
        draw=new Function("ctx","s","e","t","dt","first","ink",'"use strict";{\n'+data.scene.code+'\n}\nreturn {s,ink};');
        s=data.scene.state;
        ink=data.scene.ink;
        paper=data.scene.paper;
        testing=data.scene.testing;
        discovery=data.scene.discovery;
        if(data.scene.resume){first=false;t=data.scene.elapsed||0}
      }
      ctx.reset();
      if(!recording||data.progress==null){
        recording=paper?makePen(ctx,s,data.event):null;
        const input=ink.slice();
        const next=draw(recording?.tools||ctx,s,data.event,t,data.dt,first,input);
        if(next?.s && typeof next.s==="object")s=next.s;
        if(recording&&Array.isArray(next?.ink)){
          const offset=next.ink===input?ink.length:0;
          for(const stroke of next.ink.slice(offset))recording.tools.poly(stroke);
        }
        t+=data.dt;
        first=false;
      }
      if(paper){
        if(!recording.count())throw Error("Draw with ctx.line, ctx.poly, ctx.text etc every frame.");
        if(!discovery)recording.checkProjection(s);
        recording.paint(data.progress??1);
      }
      const state=JSON.stringify(s);
      if(!state || state.length>16000) throw Error("Keep s JSON under 16KB");
      const frame=canvas.transferToImageBitmap();
      postMessage({seq:data.seq,frame,state,t,eventType:data.event.type,evidence:testing?recording?.evidence(discovery):undefined},[frame]);
    }catch(err){
      const line=Number(err.stack?.match(/<anonymous>:(\d+):/)?.[1])-3;
      const source=Number.isFinite(line)?draw?.toString().split("\n")[line+2]:"";
      const hint=String(err).includes("ellipse")?"Replace ellipse calls with ctx.save();ctx.translate(x,y);ctx.scale(rx,ry);ctx.arc(0,0,1,0,Math.PI*2);ctx.restore();":"";
      postMessage({seq:data?.seq,error:[String(err),hint,source].filter(Boolean).join("\n").slice(0,400)});
    }
  };
}

function bridge(source){
  window.onmessage=({ports:[port],source:sender})=>{
    if(sender!==parent || !port)return;
    window.onmessage=null;
    const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
    const worker=new Worker(url);
    worker.onerror=err=>port.postMessage({error:err.message||"Worker failed"});
    worker.onmessage=({data})=>port.postMessage(data,data?.frame instanceof ImageBitmap?[data.frame]:[]);
    port.onmessage=({data})=>worker.postMessage(data);
    port.postMessage({ready:true});
  };
}

// 宿主收到沙箱那边的消息后怎么处理。纯函数，便于测试。
//   "ready"  桥就绪（不带序号）；"fail"  Worker 自己挂了（不带序号的报错）；
//   "accept" 是当前等着的那一次请求的回包；"drop"  其余一律丢弃——场景代码不等宿主请求、自己连发的帧，序号对不上或根本没有序号。
export function judgeReply(pending,data){
  if(!data||typeof data!=="object")return "drop";
  if(data.ready)return "ready";
  if(data.error!==undefined&&data.seq===undefined)return "fail";
  return pending!==null&&data.seq===pending?"accept":"drop";
}

export function startStage(scene,onFrame,onError){
  const iframe=document.createElement("iframe");
  iframe.hidden=true;
  iframe.sandbox="allow-scripts";
  const {port1,port2}=new MessageChannel();
  let raf,timer,previous=0,dead=false,idle=false;
  let tracing=!!(scene.paper&&scene.replay),started=0;
  // 每次发给沙箱的请求配一个序号；pending = 正在等回包的那一次请求的序号（没在等时为 null）
  let seq=0,pending=null;
  const paced=scene.paper&&(scene.discovery||scene.resume)&&!scene.testing;
  const queue=[];
  function stop(){
    dead=true;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    port1.close();
    iframe.remove();
  }
  function fail(message){
    if(dead)return;
    stop();
    onError(String(message).slice(0,400));
  }
  function watchdog(){
    timer=setTimeout(()=>fail("Frame timed out. Check loops and rendering cost."),3500);
  }
  function tick(now){
    if(dead)return;
    if(now-previous<(paced?125:30) && !queue.length){raf=requestAnimationFrame(tick);return}
    const dt=previous?Math.min(paced?.15:.08,(now-previous)/1000):0;
    previous=now;
    const progress=tracing?Math.min(1,(now-started)/3200):undefined;
    if(progress===1)tracing=false;
    watchdog();
    pending=++seq;
    port1.postMessage({seq,event:queue.shift()||{type:"tick"},dt,progress});
  }
  port1.onmessage=({data})=>{
    if(dead)return;
    // 只认当前等着的那一次请求的回包：对不上序号的帧与报错直接丢弃，看门狗只被这一次请求的回包清掉（伪造的帧刷不掉它）
    const verdict=judgeReply(pending,data);
    if(verdict==="drop"){data?.frame?.close?.();return}   // 丢掉的帧随手关掉，位图不堆积
    pending=null;
    clearTimeout(timer);
    if(verdict==="fail")return fail(data.error);
    if(verdict==="ready"){
      if(!previous){
        started=previous=performance.now();
        watchdog();
        pending=++seq;
        port1.postMessage({seq,scene,event:{type:"tick"},dt:0,progress:tracing?0.01:undefined});
      }
      return;
    }
    if(data.error)return fail(data.error);
    const {frame,state}=data;
    if(!(frame instanceof ImageBitmap)||frame.width!==1000||frame.height!==620||
       typeof state!=="string"||state.length>16000)return fail("Invalid frame");
    try{onFrame(frame,JSON.parse(state),Number(data.t)||0,data.evidence,data.eventType)}catch(e){fail(e.message)}
    finally{frame.close()}
    if(paced&&!tracing&&!scene.animate&&!queue.length)idle=true;
    else if(!dead)raf=requestAnimationFrame(tick);
  };
  iframe.onload=()=>iframe.contentWindow.postMessage(null,"*",[port2]);
  iframe.srcdoc=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'"><script>(${bridge})(${JSON.stringify("("+runtime+")("+inkPen+")")})<\/script>`;
  watchdog();
  document.body.append(iframe);
  return {stop,push(event){
    tracing=false;
    if(idle&&!dead){idle=false;raf=requestAnimationFrame(tick)}
    if(event.type==="move" && queue.at(-1)?.type==="move")queue.pop();
    if(queue.length<100)queue.push(event);
  }};
}
