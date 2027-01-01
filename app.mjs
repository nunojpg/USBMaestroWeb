import {USBMaestro,averageWatts} from './USBMaestro.mjs';
import {History,DAY} from './History.mjs';
const demo=new URLSearchParams(window.location?.search).has('demo');

const $=s=>document.querySelector(s),icon=d=>'<svg viewBox="0 0 24 24"><path d="'+d+'"/></svg>',grid=$('#grid');
let view=0,range=60,paused=false,t=0,latest=0;
const channels=Array.from({length:4},(_,j)=>({j,on:null,metric:1,zoom:[0,1].map(()=>({span:120,end:null,drag:null})),history:new History(),summaryPlot:1,baud:115200,lines:[]}));
function log(c,msg,k=t,tx=false){
 let el=c.el.querySelector('.logs'),bottom=el.scrollHeight-el.scrollTop-el.clientHeight<8,line=document.createElement('div'),time=document.createElement('time');
 time.textContent=new Date().toTimeString().slice(0,8);line.append(time);
 if(tx){let e=document.createElement('em');e.textContent='TX ';line.append(e)}
 line.append(msg);el.append(line);if(el.children.length>400)el.firstChild.remove();if(bottom)el.scrollTop=el.scrollHeight
}
function windowFor(c,i){
 const z=c.zoom[i];
 if(z.end!==null&&z.end-z.span<latest-DAY)z.end=null;
 const end=z.end??t;
 return {end,start:end-z.span}
}
function setZoom(c,i,span,end=null){
 c.summaryPlot=i;let z=c.zoom[i];z.span=Math.max(4,Math.min(range*2,Math.round(span)));
 z.end=end===null||z.span===range*2?null:Math.min(t,Math.max(latest-DAY+z.span,end));
 z.drag=null;draw(c)
}
function adjust(c,i,factor){
 let z=c.zoom[i],n=Math.round(z.span*factor);
 setZoom(c,i,n,z.end===null?null:z.end+(n-z.span)/2)
}
function resetPeriod(n){
 range=n;for(let c of channels){c.zoom=[0,1].map(()=>({span:n*2,end:null,drag:null}));draw(c)}
}
function switchMetric(c,m){
 c.metric=m;c.el.classList.toggle('current',m===2);c.el.querySelectorAll('.metric').forEach((b,j)=>b.setAttribute('aria-pressed',j+1===m));
 let a=c.el.querySelectorAll('canvas')[1];if(a)a.setAttribute('aria-label',m===1?'Interval average power history':'Current history');draw(c)
}
function attachPlot(c,a,i){
 let box=a.parentElement,ctrl=box.querySelector('.zoom'),x=e=>Math.min(1,Math.max(0,(e.clientX-a.getBoundingClientRect().left-45)/(a.clientWidth-51)));
 ctrl.querySelector('.minus').onclick=()=>adjust(c,i,2);
 ctrl.querySelector('.plus').onclick=()=>adjust(c,i,.5);
 ctrl.querySelector('.reset').onclick=a.ondblclick=()=>setZoom(c,i,range*2);
 a.onpointerdown=e=>{
 if(e.button!==0)return;
 a.setPointerCapture(e.pointerId);let z=c.zoom[i];z.drag={id:e.pointerId,x:x(e),to:x(e),...windowFor(c,i)}
 };
 a.onpointermove=e=>{let d=c.zoom[i].drag;if(d&&e.pointerId===d.id){d.to=x(e);chart(a,c,i)}};
 a.onpointerup=e=>{
 let z=c.zoom[i],d=z.drag;if(!d||e.pointerId!==d.id)return;
 let u=x(e),f=Math.abs(u-d.x);z.drag=null;
 if(f*(a.clientWidth-51)>6)setZoom(c,i,z.span*f,d.start+Math.max(u,d.x)*z.span);else draw(c)
 };
 a.onpointercancel=()=>{c.zoom[i].drag=null;draw(c)};
 a.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey||!e.deltaY)return;e.preventDefault();adjust(c,i,e.deltaY<0?.5:2)},{passive:false})
}
function duration(n){
 const seconds=Math.round(n*500)/1000;
 if(seconds<60)return seconds+'s';
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
 const tail=Math.floor(seconds%60);
 return (hours?hours+'h':'')+(minutes?minutes+'m':'')+(tail?tail+'s':'')
}
function chart(canvas,c,i){
 let w=canvas.clientWidth,h=canvas.clientHeight;if(!w)return;
 let z=c.zoom[i],m=i?c.metric:0;

 let {start,end}=z.drag||windowFor(c,i);
 let ctrl=canvas.parentElement.querySelector('.zoom'),reset=ctrl.querySelector('.reset');
 reset.textContent=(z.end!==null?'Ⅱ ':'')+duration(z.span);
 reset.classList.toggle('magnified',z.span!==range*2);
 ctrl.querySelector('.minus').disabled=z.span===range*2;ctrl.querySelector('.plus').disabled=z.span<=4;
 let r=devicePixelRatio;canvas.width=w*r;canvas.height=h*r;let a=canvas.getContext('2d');a.scale(r,r);
 if(w<=51)return;
 let {low,high,lo,hi,last,lastX,breaks}=c.history.plot(m,start,end,w-51);
 if(!Number.isFinite(lo))return;
 let pad=Math.max((hi-lo)*.25,m===2?.5:.005);
 lo=lo>=0?Math.max(0,lo-pad):lo-pad;hi+=pad;
 let color=['#85fff2','#ffdc76','#adff97'][m],Y=v=>8+(h-30)*(hi-v)/(hi-lo);
 a.font='10px monospace';a.fillStyle='#92b9c3';a.strokeStyle='#285056';a.beginPath();
 const L=45,R=w-6,T=8,B=h-22,cx=(L+R)/2,cy=(T+B)/2;
 for(let j=0;j<=10;j++){let x=L+(R-L)*j/10;a.moveTo(x,T);a.lineTo(x,B)}
 for(let j=0;j<=6;j++){let y=T+(B-T)*j/6;a.moveTo(L,y);a.lineTo(R,y)}
 a.stroke();a.beginPath();a.strokeStyle='#48747a';a.moveTo(L,cy);a.lineTo(R,cy);a.moveTo(cx,T);a.lineTo(cx,B);
 for(let j=1;j<50;j++){let x=L+(R-L)*j/50;a.moveTo(x,cy-2);a.lineTo(x,cy+2)}
 for(let j=1;j<30;j++){let y=T+(B-T)*j/30;a.moveTo(cx-2,y);a.lineTo(cx+2,y)}
 a.stroke();a.beginPath();
 for(let j=0;j<3;j++){let v=hi-(hi-lo)*j/2;a.fillText(v.toFixed(m===2?1:Math.max(Math.abs(lo),Math.abs(hi))>=10?2:3),0,Y(v)+3)}
 for(let j=0;j<3;j++){a.textAlign=['left','center','right'][j];let lag=t-end+z.span*(1-j/2);a.fillText(lag?'−'+duration(lag):'now',L+(R-L)*j/2,h-5)}
 for(let x=0;x<low.length;x++){
   if(!Number.isFinite(low[x]))continue;
   if(breaks.has(x))a.moveTo(45+x,Y(low[x]));else a.lineTo(45+x,Y(low[x]));
   if(high[x]!==low[x])a.lineTo(45+x,Y(high[x]));
 }
 a.strokeStyle=color+'25';a.lineWidth=5;a.stroke();a.strokeStyle=color;a.lineWidth=1.6;a.stroke();
 if(Number.isFinite(last)){a.beginPath();a.arc(45+lastX,Y(last),3,0,7);a.fillStyle=color;a.fill()}
 if(z.drag){a.fillStyle='#d5fff640';a.fillRect(45+z.drag.x*(w-51),0,(z.drag.to-z.drag.x)*(w-51),h-22)}
}
const edit=$('#edit'),alias=$('#alias');let target;
function nameChannel(c,name){
 c.name=name;let id='CH '+(c.j+1),title=name||id,btn=c.el.querySelector('.rename'),tab=$('#views').children[c.j+1];
 c.el.querySelector('.focus').textContent=title;btn.title='Rename '+title;btn.setAttribute('aria-label',btn.title);
 tab.textContent=name?(c.j+1)+' · '+name:id;tab.title=name?id+' · '+name:id;
}
function rename(c){
 target=c;$('#edit label').textContent='Rename channel '+(c.j+1);alias.value=c.name;alias.placeholder='CH '+(c.j+1);edit.showModal();alias.select()
}
$('#cancel').onclick=()=>edit.close();
$('#save').onclick=()=>{
 let name=alias.value.trim();nameChannel(target,name);
 try{localStorage.setItem('USBMaestro.name.'+target.j,name)}catch{alert('Storage unavailable. This name will last for this session only.')}
 edit.close()
};
alias.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('#save').click()};

function draw(c){
 if(c.el.hidden)return;
 const h=c.history,tiles=c.el.querySelectorAll('b');
 const fmt=(v,n)=>Number.isFinite(v)?v.toFixed(n):'—';
 const windows=c.zoom.map((z,i)=>z.drag||windowFor(c,i));
 const selected=windows[c.summaryPlot],{start,end}=selected;
 const stats=h.summary(start,end);
 const different=windows.some(w=>w.start!==start||w.end!==end);
 const label=different?['Voltage','Power','Current'][c.summaryPlot?c.metric:0]+' · ':'';
 const coverage=label+duration(stats.covered)+' / '+duration(end-start);
 const energy=c.el.querySelector('.energy');
 energy.textContent='Energy '+fmt(stats.wh,6)+' Wh · '+coverage;
 energy.title='Valid time / selected time for energy and both averages';
 for(let i=0;i<2;i++){
   const m=i?c.metric:0,w=windows[i];
   let k=h.index(w.end);
   if(k===h.next||h.time[k%h.capacity]>w.end)k--;
   const value=k>=h.first&&h.time[k%h.capacity]>=w.start?h.series[m][k%h.capacity]:NaN;
   tiles[i].innerHTML=fmt(value,m===2?1:3)+' <small>'+['V','W','mA'][m]+'</small>';
 }
 tiles[2].innerHTML=fmt(stats.ma,1)+' <small>mA</small>';
 tiles[3].innerHTML=fmt(stats.watts,3)+' <small>W</small>';
 tiles[2].title=coverage+' · Estimated from current readings';
 tiles[3].title=coverage+' · From the PAC1944 power accumulator';
 c.el.querySelectorAll('canvas').forEach((a,i)=>chart(a,c,i))
}
function show(n){
 view=n;grid.classList.toggle('single',!!n);
 channels.forEach(c=>{c.el.hidden=!!n&&n!==c.j+1;c.el.style.display=c.el.hidden?'none':'';c.el.querySelector('.focus').title=(n?'Show all channels':'Expand')+' · '+(c.name||'CH '+(c.j+1));draw(c);let l=c.el.querySelector('.logs');l.scrollTop=l.scrollHeight});
 $('#views').querySelectorAll('button').forEach((b,i)=>b.classList.toggle('active',n===i))
}
function updateRelay(c){
 for(const on of [true,false]){
  const button=c.el.querySelector(on?'.turnOn':'.turnOff');
  button.setAttribute('aria-pressed',String(c.on===on));
  button.setAttribute('aria-label','Channel '+(c.j+1)+' relay '+(on?'ON':'OFF'));
 }
}
let device=null,ready=false,closing=false,polling=false,timer,firstTime;
const connect=$('#connect'),notice=$('#notice');
function report(text){notice.textContent=text;notice.hidden=!text}
function controls(c){
 const off=!ready||c.pending;
 c.el.querySelectorAll('.relayKeys button,select,form input,form button').forEach(e=>e.disabled=off);
 if(c.awaitingRelay) c.el.querySelectorAll('.relayKeys button').forEach(e=>e.disabled=true);
 updateRelay(c)
}
function showRate(c,rate){
 const sel=c.el.querySelector('select');
 if(rate && ![...sel.options].some(o=>o.value===String(rate)))sel.add(new Option(String(rate),String(rate)));
 sel.value=rate?String(rate):'';
 c.baud=rate
}
async function control(c,action){
 if(!ready||c.pending)return;
 const client=device;
 c.pending=true;c.revision++;controls(c);
 try{await action(client)}
 catch(e){if(device===client)log(c,'Error: '+e.message)}
 finally{if(device===client){c.revision++;c.pending=false;controls(c);showRate(c,c.baud)}}
}
function setRelay(c,on){
 if(c.on===on||c.awaitingRelay)return;
 control(c,async client=>{
   // ACK completes the command. Only complete snapshots establish relay state.
   await client.relay(c.j+1,on);
   if(client===device)c.awaitingRelay=true;
 })
}
function wire(c){
 const el=c.el;
 c.revision=0;c.pending=false;c.awaitingRelay=false;
 el.querySelector('select').onchange=e=>{
   const rate=Number(e.target.value);showRate(c,c.baud);
   control(c,async client=>{
     const actual=await client.baud(c.j+1,rate);
     if(client===device){showRate(c,actual);log(c,actual+' baud')}
   })
 };
 el.querySelector('form').onsubmit=e=>{
   e.preventDefault();const input=el.querySelector('input'),text=input.value;
   if(!text)return;
   const suffix=['','\n','\r','\r\n'][el.querySelector('.ending').selectedIndex];
   control(c,async client=>{
     await client.tx(c.j+1,text+suffix);
     if(client===device){log(c,text,t,true);input.value=''}
   })
 };
 el.querySelector('.clear').onclick=()=>{el.querySelector('.logs').replaceChildren();c.decoder=new TextDecoder()};
}
function resetSession(){
 t=latest=0;firstTime=undefined;ready=false;paused=false;
 for(const c of channels){
   c.history.clear();c.on=null;c.pending=false;c.awaitingRelay=false;c.uart_rx_dropped=0;
   c.decoder=new TextDecoder();c.el.querySelector('.logs').replaceChildren();
   showRate(c,0);controls(c);c.el.querySelector('.energy').textContent='Energy —';
 }
 resetPeriod(range);playback()
}
async function tick(client){
 if(client!==device||polling)return;
 polling=true;
 const revisions=channels.map(c=>c.revision);
 const afterAck=channels.map(c=>c.awaitingRelay);
 try{
  const rows=await client.poll();
  if(device!==client)return;
  // poll() validates the entire four-channel snapshot before resolving.
  if(!ready)grid.hidden=false;
  const count=rows[0].sample_count;
  firstTime??=count;
  let next=Number(count-firstTime)/512;
  if(next<latest){
    firstTime=count;next=0;paused=false;
    for(const c of channels)c.history.clear();
    resetPeriod(range);playback();
  }
  latest=next;
  if(paused&&latest-t>=DAY){paused=false;playback()}
  if(!paused)t=latest;
  for(const row of rows){
    const c=channels[row.ch-1],el=c.el;
    // The persistent relay can change locally, even while TX is busy,
    // charts are paused or electrical measurements are unavailable.
    c.on=row.on;
    if(afterAck[c.j])c.awaitingRelay=false;
    controls(c);
    if(!c.pending&&c.revision===revisions[c.j])showRate(c,row.baud);
    c.history.push(latest,row);
    if(c.uart_rx_dropped!==row.uart_rx_dropped){log(c,'UART RX dropped total: '+row.uart_rx_dropped);c.uart_rx_dropped=row.uart_rx_dropped}
    if(!paused)draw(c);
  }
  if(!ready){ready=true;channels.forEach(controls);playback();report('')}
 }catch(e){if(client===device)await disconnect(e.message)}
 finally{if(device===client)polling=false}
}
async function disconnect(reason=''){
 if(closing)return;
 closing=true;connect.disabled=true;clearInterval(timer);
 const client=device;
 device=null;polling=false;ready=false;paused=false;
 for(const c of channels){c.on=null;controls(c);showRate(c,0)}
 playback();report(reason||'Disconnected. Reconnect to read the current device state.');
 try{await client?.close()}catch{}

 connect.textContent='Connect';connect.disabled=false;closing=false
}
connect.onclick=async()=>{
 if(device)return disconnect();
 if(!demo&&!navigator.usb){report('WebUSB unavailable. Open this site on localhost in desktop Chrome.');return}
 connect.disabled=true;
 try{
   let client;
   client=device=demo?simulation():await USBMaestro.connect((ch,bytes)=>{
     if(!client||device!==client)return;
     const c=channels[ch-1],text=c.decoder.decode(bytes,{stream:true});
     if(text)log(c,text)
   });
   resetSession();report('Waiting for the first complete reply from all four channels…');
   connect.textContent='Disconnect';connect.disabled=false;
   client.task.then(()=>{if(client===device)disconnect(client.failure?.message||'USB device disconnected')});
   timer=setInterval(()=>tick(client),500);tick(client)
 }catch(e){await disconnect(e.name==='NotFoundError'?'No device selected.':e.message)}
};
for(let c of channels){
 c.history.clear();
 let el=c.el=document.createElement('article');grid.append(el);
 el.innerHTML='<div class="row head"><div class="name"><button class="focus"></button><button class="rename">'+icon('M4 16L16 4l4 4L8 20H4zM13 7l4 4')+'</button></div><div class="relayKeys" role="group" aria-label="Channel '+(c.j+1)+' relay"><button class="turnOn">ON</button><button class="turnOff">OFF</button></div></div>'+
 ['Voltage','Power'].map((m,i)=>'<section><div class="row">'+(i?'<div class="metrics"><button class="metric" aria-pressed="true" title="Average power between consecutive PAC1944 snapshots">Power</button><button class="metric" aria-pressed="false">Current</button></div>':'<span>Voltage</span>')+'<div class="zoom"><button class="minus" title="Zoom out">−</button><button class="reset" title="Reset plot to live period">1m</button><button class="plus" title="Zoom in">+</button></div><b></b></div><canvas title="Drag to inspect a time interval · Scroll to zoom · Double-click to reset" aria-label="'+m+' history"></canvas></section>').join('')+
 '<div class="averages"><div><span>Avg current</span><b></b></div><div><span>Avg power</span><b></b></div></div><div class="energy">Energy —</div><aside><div class="row uart"><div class="group">'+icon('M4 5l7 7-7 7m9 0h7')+'UART</div><div class="group"><select aria-label="Baud rate" title="Baud rate">'+[4800,9600,19200,38400,57600,115200,230400,460800,921600].map(n=>'<option '+(n===115200?'selected':'')+'>'+n+'</option>').join('')+'</select><button class="clear">'+icon('M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7')+'Clear</button></div></div><div class="logs"></div><form>❯<input placeholder="Send command…" aria-label="UART command" autocomplete="off"><select class="ending" aria-label="TX line ending"><option>None</option><option>LF</option><option>CR</option><option>CRLF</option></select><button title="Send">'+icon('M20 5v10H4m6-6-6 6 6 6')+'</button></form></aside>';
 el.querySelectorAll('canvas').forEach((a,i)=>attachPlot(c,a,i));el.querySelectorAll('.metric').forEach((b,i)=>b.onclick=()=>switchMetric(c,i+1));
 el.querySelector('.rename').onclick=()=>rename(c);el.querySelector('.focus').onclick=()=>show(view?0:c.j+1);
 el.querySelector('.turnOn').onclick=()=>setRelay(c,true);
 el.querySelector('.turnOff').onclick=()=>setRelay(c,false);
 wire(c);controls(c);showRate(c,0);
}
for(let n=0;n<5;n++){let b=document.createElement('button');b.innerHTML=n?'CH '+n:'ALL';b.onclick=()=>show(n);$('#views').append(b)}
for(let c of channels){let name='';try{name=localStorage.getItem('USBMaestro.name.'+c.j)??name}catch{} nameChannel(c,name)}
for(let n of [10,60,300,900,3600,21600,43200,86400]){let b=document.createElement('button');b.textContent=duration(n*2);b.classList.toggle('active',range===n);b.onclick=()=>{resetPeriod(n);$('#ranges .active').classList.remove('active');b.classList.add('active')};$('#ranges').append(b)}
function playback(){grid.hidden=!ready;$('#pause').innerHTML=paused?icon('M6 4l13 8-13 8z')+'Resume':icon('M8 5v14M16 5v14')+'Pause';$('.status').textContent=!ready?(device?'Waiting':'Offline'):paused?'Paused':'Live';$('.status').classList.toggle('paused',!ready||paused);$('#pause').disabled=!ready;$('#pause').title='Freeze plot updates. USB polling and UART logging continue.'}
$('#pause').onclick=()=>{paused=!paused;playback();if(!paused){t=latest;channels.forEach(draw)}};
playback();show(0);window.onresize=()=>channels.forEach(draw);

function simulation(){
 let tick=0;
 const state=channels.map((_,j)=>({on:j!==2,baud:115200,vacc:0n}));
 return {
   task:new Promise(()=>{}),close(){},
   relay(ch,on){state[ch-1].on=on},
   baud(ch,rate){return state[ch-1].baud=rate},
   tx(ch,text){log(channels[ch-1],'Echo '+text)},
   poll(){
     const sample_count=BigInt(tick++)*512n;
     return state.map((s,j)=>{
       const volts=s.on?[5,3.3,1.8,8][j]+.015*Math.sin(tick+j):0;
       const amps=s.on?.2+j*.12+.05*Math.sin(tick/4+j):0;
       if(s.prev)s.vacc+=BigInt(Math.round(volts*amps*512*2**30/90));
       const row={ch:j+1,valid:true,sample_count,vacc:s.vacc,on:s.on,baud:s.baud,volts,amps,uart_rx_dropped:0};
       row.watts=averageWatts(s.prev,row);s.prev=row;return row
     })
   }
 }
}
if(demo){$('.demo').textContent='SIMULATION';connect.onclick()}
