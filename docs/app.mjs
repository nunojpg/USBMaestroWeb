import {USBMaestro,averageWatts} from './USBMaestro.mjs';
import {History,DAY} from './History.mjs';
import {UartTerminal,TerminalTx,loadTerminals,installTerminalStyle} from './Terminal.mjs';
// Keep the icon relative to the deployed app (including GitHub Pages subpaths).
// Existing HTML can also declare <link rel="icon" href="./favicon.ico">.
if(!document.querySelector('link[rel~="icon"]')){
 const icon=document.createElement('link');
 icon.rel='icon';icon.type='image/x-icon';
 icon.href=new URL('./favicon.ico',import.meta.url).href;
 document.head.append(icon);
}
const demo=new URLSearchParams(window.location?.search).has('demo');

const $=s=>document.querySelector(s),icon=d=>'<svg viewBox="0 0 24 24"><path d="'+d+'"/></svg>',grid=$('#grid');
let view=0,range=60,paused=false,t=0,latest=0;
const channels=Array.from({length:4},(_,j)=>({j,on:null,metric:1,zoom:[0,1].map(()=>({span:120,end:null,drag:null})),history:new History(),summaryPlot:1,baud:115200}));
function uartStatus(c,message=''){
 const e=c.el.querySelector('.uart-status');
 e.textContent=message;e.hidden=!message;
}
installTerminalStyle();
function windowFor(c,i){
 const z=c.zoom[i];
 if(z.end!==null&&z.end-z.span<latest-DAY)z.end=null;
 const end=z.end??t;
 return {end,start:end-z.span}
}
function setZoom(c,i,span,end=null){
 c.summaryPlot=i;let z=c.zoom[i];z.span=Math.max(4,Math.min(range*2,Math.round(span)));
 z.end=end===null||z.span===range*2?null:Math.min(t,Math.max(latest-DAY+z.span,end));
 z.drag=null;redraw()
}
function adjust(c,i,factor){
 let z=c.zoom[i],n=Math.round(z.span*factor);
 setZoom(c,i,n,z.end===null?null:z.end+(n-z.span)/2)
}
function resetPeriod(n){
 range=n;for(let c of channels){c.zoom=[0,1].map(()=>({span:n*2,end:null,drag:null}))}redraw()
}
function switchMetric(c,m){
 c.metric=m;c.el.classList.toggle('current',m===2);c.el.querySelectorAll('.metric').forEach((b,j)=>b.setAttribute('aria-pressed',j+1===m));
 let a=c.el.querySelectorAll('section canvas')[1];if(a)a.setAttribute('aria-label',m===1?'Interval average power history':'Current history');redraw()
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
 if(f*(a.clientWidth-51)>6)setZoom(c,i,z.span*f,d.start+Math.max(u,d.x)*z.span);else redraw()
 };
 a.onpointercancel=()=>{c.zoom[i].drag=null;redraw()};
 a.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey||!e.deltaY)return;e.preventDefault();adjust(c,i,e.deltaY<0?.5:2)},{passive:false})
}
// Coverage uses half-second ticks. Truncate only the displayed time.
function coverageDuration(ticks){
 return ticks>0&&ticks<2?'<1s':duration(Math.floor(ticks/2)*2);
}
function duration(n){
 const seconds=Math.round(n*500)/1000;
 if(seconds<60)return seconds+'s';
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
 const tail=Math.floor(seconds%60);
 return (hours?hours+'h':'')+(minutes?minutes+'m':'')+(tail?tail+'s':'')
}
// History stores current in mA. The graticule and axis labels use A.
const sync=[true,true,true];
for(const [m,id] of ['#syncV','#syncW','#syncA'].entries()){
 const button=$(id);
 button.onclick=()=>{
   sync[m]=!sync[m];
   button.setAttribute('aria-pressed',String(sync[m]));
   redraw();
 };
}
function limits(m,lo,hi){
 // Use integer tenths. Keep exact grid hits inside the plot unless at full scale.
 const unit=m===2?1000:1;
 return {
   lo:Math.max(0,Math.ceil(lo*10/unit)-1)*unit/10,
   hi:Math.min([90,900,100][m],Math.floor(hi*10/unit)+1)*unit/10
 };
}
function redraw(){
 // Compute all ranges from the same complete snapshot before drawing any trace.
 const shared=sync.map(()=>({lo:Infinity,hi:-Infinity}));
 const plots=[];
 for(const c of channels){
   if(c.el.hidden)continue;
   drawReadings(c);
   c.el.querySelectorAll('section canvas').forEach((canvas,i)=>{
     const width=canvas.clientWidth-51;
     if(width<=0)return;
     const m=i?c.metric:0,{start,end}=c.zoom[i].drag||windowFor(c,i);
     const data=c.history.plot(m,start,end,width);
     const bounds=sync[m]?shared[m]:{lo:Infinity,hi:-Infinity};
     bounds.lo=Math.min(bounds.lo,data.lo);
     bounds.hi=Math.max(bounds.hi,data.hi);
     c.zoom[i].frame={data,bounds};
     plots.push({canvas,c,i});
   });
 }
 for(const {canvas,c,i} of plots)chart(canvas,c,i);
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
 if(!z.frame)return;
 const {data:{low,high,last,lastX,breaks},bounds}=z.frame;
 if(!Number.isFinite(bounds.lo))return;
 const {lo,hi}=limits(m,bounds.lo,bounds.hi);
 const color=['#85fff2','#ffdc76','#adff97'][m],Y=v=>8+(h-30)*(hi-v)/(hi-lo);
 const L=45,R=w-6,T=8,B=h-22;
 a.font='10px monospace';a.textAlign='right';a.fillStyle='#bad5db';
 a.strokeStyle='#285056';a.beginPath();
 for(let j=0;j<=10;j++){let x=L+(R-L)*j/10;a.moveTo(x,T);a.lineTo(x,B)}
 a.stroke();
 {
   const unit=m===2?1000:1,suffix=[' V',' W',' A'][m];
   const first=Math.round(lo*10/unit),lastTick=Math.round(hi*10/unit);
   const spacing=(B-T)/(lastTick-first);
   // Whole-number indices prevent cumulative floating point tick drift.
   for(const major of [false,true]){
     a.beginPath();
     a.lineWidth=major?1:.6;
     a.strokeStyle=major?'#59868e':spacing<2?'#214048':'#284c53';
     for(let k=first;k<=lastTick;k++){
       if((k%10===0)!==major)continue;
       const y=Y(k*unit/10);
       a.moveTo(L,y);a.lineTo(R,y);

     }
     a.stroke();
   }
   // Always label both bounds, even if the whole view lies between major lines.
   const labelEvery=10*Math.max(1,Math.ceil(11/(10*spacing)));
   for(let k=first;k<=lastTick;k++){
     const edge=k===first||k===lastTick;
     if(!edge && spacing<11 && (k%labelEvery!==0||Math.min(k-first,lastTick-k)*spacing<11))continue;
     a.fillText(k/10+suffix,L-5,Y(k*unit/10)+3);
   }
 }
 a.beginPath();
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

function drawReadings(c){
 if(c.el.hidden)return;
 const h=c.history,tiles=c.el.querySelectorAll('section .row b');
 const fmt=(v,n)=>Number.isFinite(v)?v.toFixed(n):'—';
 const windows=c.zoom.map((z,i)=>z.drag||windowFor(c,i));
 const selected=windows[c.summaryPlot],{start,end}=selected;
 const stats=h.summary(start,end);
 const different=windows.some(w=>w.start!==start||w.end!==end);
 const label=different?['Voltage','Power','Current'][c.summaryPlot?c.metric:0]+' · ':'';
 const coverage=label+coverageDuration(stats.covered)+'/'+coverageDuration(end-start);
 const summary=c.el.querySelector('.period-summary');
 summary.querySelector('.summary-current').textContent=fmt(stats.ma/1000,3)+'A';
 summary.querySelector('.summary-power').textContent=fmt(stats.watts,3)+'W';
 // Keep micro-Wh resolution, without unnecessary trailing zeroes.
 const wh=Number.isFinite(stats.wh)?stats.wh.toFixed(6).replace(/\.?0+$/,''):'—';
 summary.querySelector('.summary-total').textContent=wh+'Wh';
 summary.querySelector('.summary-period').textContent=coverage;
 summary.title='Average current, average power and total energy over the selected period. Valid time / selected time: '+coverage;
 for(let i=0;i<2;i++){
   const m=i?c.metric:0,w=windows[i];
   let k=h.index(w.end);
   if(k===h.next||h.time[k%h.capacity]>w.end)k--;
   const value=k>=h.first&&h.time[k%h.capacity]>=w.start?h.series[m][k%h.capacity]:NaN;
   tiles[i].innerHTML=fmt(value,m===2?1:3)+' <small>'+['V','W','mA'][m]+'</small>';
 }

}
function show(n){
 view=n;grid.classList.toggle('single',!!n);
 channels.forEach(c=>{c.el.hidden=!!n&&n!==c.j+1;c.el.style.display=c.el.hidden?'none':'';c.el.querySelector('.focus').title=(n?'Show all channels':'Expand')+' · '+(c.name||'CH '+(c.j+1));c.terminal?.fit()});
 redraw();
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
 c.el.querySelectorAll('.relayKeys button,.baud').forEach(e=>e.disabled=off);
 c.el.querySelector('.terminal-ending').disabled=!ready;
 c.terminal?.setEnabled(ready);
 if(c.awaitingRelay) c.el.querySelectorAll('.relayKeys button').forEach(e=>e.disabled=true);
 updateRelay(c)
}
function showRate(c,rate){
 const sel=c.el.querySelector('.baud');
 if(rate && ![...sel.options].some(o=>o.value===String(rate)))sel.add(new Option(String(rate),String(rate)));
 sel.value=rate?String(rate):'';
 c.baud=rate
}
async function control(c,action){
 if(!ready||c.pending)return;
 const client=device;
 c.pending=true;c.revision++;controls(c);
 try{await action(client)}
 catch(e){if(device===client)uartStatus(c,'Error: '+e.message)}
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
 c.txQueue=new TerminalTx((client,bytes)=>client.tx(c.j+1,bytes),msg=>uartStatus(c,msg));
 c.txQueue.reset();
 c.terminal=new UartTerminal(el.querySelector('.logs'),
   bytes=>{if(ready&&device)c.txQueue.push(bytes)},msg=>uartStatus(c,msg));
 el.querySelector('.baud').onchange=e=>{
   const rate=Number(e.target.value);showRate(c,c.baud);
   control(c,async client=>{
     const actual=await client.baud(c.j+1,rate);
     if(client===device){showRate(c,actual);uartStatus(c)}
   })
 };
 el.querySelector('.terminal-ending').onchange=e=>{c.terminal.ending=e.target.value};
 el.querySelector('.clear').onclick=()=>{c.terminal.clear();c.terminal.focus()};
}
function resetSession(){
 t=latest=0;firstTime=undefined;ready=false;paused=false;
 for(const c of channels){
   c.history.clear();c.on=null;c.pending=false;c.awaitingRelay=false;c.uart_rx_dropped=0;
   c.terminal.reset();c.txQueue.reset(device);uartStatus(c);
   showRate(c,0);controls(c);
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
  if(!ready){grid.hidden=false;channels.forEach(c=>c.terminal.fit());}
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
    if(c.uart_rx_dropped!==row.uart_rx_dropped){uartStatus(c,row.uart_rx_dropped?'UART RX dropped total: '+row.uart_rx_dropped:'');c.uart_rx_dropped=row.uart_rx_dropped}
  }
  if(!paused)redraw();
  if(!ready){
    // Remember a board only after a complete protocol v3 response.
    if(client.dev?.serialNumber){
      preferred=client.dev.serialNumber;
      try{localStorage.setItem(serialKey,preferred)}catch{}
    }
    ready=true;channels.forEach(controls);playback();report('');
  }
 }catch(e){if(client===device)await disconnect(e.message)}
 finally{if(device===client)polling=false}
}
const serialKey='USBMaestro.serial';
let preferred='',opening=false,manualStop=false,rescan=false;
try{preferred=localStorage.getItem(serialKey)||''}catch{}
function retryInsertion(){
 if(rescan&&!opening&&!closing){
   rescan=false;
   if(!device&&!manualStop)void startConnection(true);
 }
}
async function disconnect(reason=''){
 if(closing)return;
 closing=true;connect.disabled=true;clearInterval(timer);
 const client=device;
 device=null;polling=false;ready=false;paused=false;
 for(const c of channels){c.on=null;c.txQueue.reset();controls(c);showRate(c,0)}
 playback();report(reason||'Disconnected. Reconnect to read the current device state.');
 try{await client?.close()}catch{}

 connect.textContent='Connect';connect.disabled=false;closing=false;retryInsertion()
}
async function startConnection(automatic){
 if(device||opening||closing)return;
 if(!demo&&!navigator.usb){report('WebUSB unavailable. Open this site on localhost in desktop Chrome.');return}
 opening=true;connect.disabled=true;
 try{
   await terminalReady;
   const candidate=automatic?await USBMaestro.authorized(preferred):null;
   if(automatic&&!candidate)return;
   let client;
   client=device=demo?simulation():await USBMaestro.connect((ch,bytes)=>{
     if(!client||device!==client)return;
     channels[ch-1].terminal.write(bytes)
   },candidate);
   resetSession();report('Waiting for the first complete reply from all four channels…');
   connect.textContent='Disconnect';connect.disabled=false;
   client.task.then(()=>{if(client===device)disconnect(client.failure?.message||'USB device disconnected')});
   timer=setInterval(()=>tick(client),500);tick(client)
 }catch(e){await disconnect(e.name==='NotFoundError'?'No device selected.':e.message)}
 finally{opening=false;connect.disabled=closing;retryInsertion()}
}
connect.onclick=()=>{
 if(device){manualStop=true;return disconnect()}
 manualStop=false;return startConnection(false)
};
for(let c of channels){
 c.history.clear();
 let el=c.el=document.createElement('article');grid.append(el);
 el.innerHTML='<div class="row head"><div class="name"><button class="focus"></button><button class="rename">'+icon('M4 16L16 4l4 4L8 20H4zM13 7l4 4')+'</button></div><div class="relayKeys" role="group" aria-label="Channel '+(c.j+1)+' relay"><button class="turnOn">ON</button><button class="turnOff">OFF</button></div></div>'+
 ['Voltage','Power'].map((m,i)=>'<section><div class="row">'+(i?'<div class="metrics"><button class="metric" aria-pressed="true" title="Average power between consecutive PAC1944 snapshots">Power</button><button class="metric" aria-pressed="false">Current</button></div>':'<span>Voltage</span>')+'<div class="zoom"><button class="minus" title="Zoom out">−</button><button class="reset" title="Reset plot to live period">1m</button><button class="plus" title="Zoom in">+</button></div><b></b></div><canvas title="Drag to inspect a time interval · Scroll to zoom · Double-click to reset" aria-label="'+m+' history"></canvas></section>').join('')+
 '<div class="averages period-summary"><div class="summary-column"><span class="summary-label">Average</span><div class="summary-values"><div class="summary-reading summary-current">—A</div><div class="summary-reading summary-power">—W</div><div class="summary-period">0s/1m</div></div></div><div class="summary-column"><span class="summary-label">Total</span><div class="summary-reading summary-total">—Wh</div></div></div><aside><div class="row uart"><div class="group">'+icon('M4 5l7 7-7 7m9 0h7')+'UART</div><div class="group"><select class="baud" aria-label="Baud rate" title="Baud rate">'+[4800,9600,19200,38400,57600,115200,230400,460800,921600].map(n=>'<option '+(n===115200?'selected':'')+'>'+n+'</option>').join('')+'</select><select class="terminal-ending" aria-label="Enter key line ending" title="Enter sends CR, LF or CRLF"><option value="CR">CR</option><option value="LF">LF</option><option value="CRLF">CRLF</option></select><button class="clear">'+icon('M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7')+'Clear</button></div></div><div class="logs terminal-host" aria-label="Channel '+(c.j+1)+' UART terminal"></div><div class="uart-status" role="status" hidden></div></aside>';
 el.querySelectorAll('section canvas').forEach((a,i)=>attachPlot(c,a,i));el.querySelectorAll('.metric').forEach((b,i)=>b.onclick=()=>switchMetric(c,i+1));
 el.querySelector('.rename').onclick=()=>rename(c);el.querySelector('.focus').onclick=()=>show(view?0:c.j+1);
 el.querySelector('.turnOn').onclick=()=>setRelay(c,true);
 el.querySelector('.turnOff').onclick=()=>setRelay(c,false);
 wire(c);controls(c);showRate(c,0);
}
for(let n=0;n<5;n++){let b=document.createElement('button');b.innerHTML=n?'CH '+n:'ALL';b.onclick=()=>show(n);$('#views').append(b)}
for(let c of channels){let name='';try{name=localStorage.getItem('USBMaestro.name.'+c.j)??name}catch{} nameChannel(c,name)}
for(let n of [10,60,300,900,3600,21600,43200,86400]){let b=document.createElement('button');b.textContent=duration(n*2);b.classList.toggle('active',range===n);b.onclick=()=>{resetPeriod(n);$('#ranges .active').classList.remove('active');b.classList.add('active')};$('#ranges').append(b)}
function playback(){grid.hidden=!ready;$('#pause').innerHTML=paused?icon('M6 4l13 8-13 8z')+'Resume':icon('M8 5v14M16 5v14')+'Pause';$('.status').textContent=!ready?(device?'Waiting':'Offline'):paused?'Paused':'Live';$('.status').classList.toggle('paused',!ready||paused);$('#pause').disabled=!ready;$('#pause').title='Freeze plot updates. USB polling and UART terminals continue.'}
$('#pause').onclick=()=>{paused=!paused;playback();if(!paused){t=latest;redraw()}};
playback();show(0);window.onresize=()=>{redraw();channels.forEach(c=>c.terminal.fit())};
connect.disabled=true;
const terminalReady=loadTerminals().then(deps=>{
 channels.forEach(c=>c.terminal.setup(deps));
 if(!opening&&!closing)connect.disabled=false;
});
terminalReady.catch(e=>report('UART terminal unavailable: '+e.message+'. Check internet access, or install the local vendor files and use ?local-terminal.'));

function simulation(){
 let tick=0;
 const state=channels.map((_,j)=>({on:j!==2,baud:115200,vacc:0n}));
 return {
   task:new Promise(()=>{}),close(){},
   relay(ch,on){state[ch-1].on=on},
   baud(ch,rate){return state[ch-1].baud=rate},
   tx(ch,bytes){const data=bytes.length===1&&bytes[0]===13?Uint8Array.of(13,10):bytes;channels[ch-1].terminal.write(data);return bytes.length},
   poll(){
     if(tick===0)channels.forEach(c=>c.terminal.write(new TextEncoder().encode('\x1b[32mUSBMaestro demo\x1b[0m\r\nCH '+(c.j+1)+' ready\r\n> ')));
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

else if(navigator.usb?.getDevices){
 navigator.usb.addEventListener('connect',event=>{
   if(manualStop||!USBMaestro.matches(event.device)||device)return;
   rescan=true;retryInsertion();
 });
 navigator.usb.addEventListener('disconnect',event=>{
   if(device?.dev===event.device)void disconnect('USBMaestro disconnected. Waiting for reconnection…');
 });
 void startConnection(true);
}
