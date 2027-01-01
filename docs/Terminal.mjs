// USBMaestro terminals. No build step; pinned CDN by default.
// Add ?local-terminal to use explicitly installed docs/vendor assets offline.
const XTERM='https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0';
const FIT='https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0';
const local=name=>new URL('./vendor/'+name,import.meta.url).href;

function asset(type,url){
  return new Promise((resolve,reject)=>{
    const el=document.createElement(type);
    if(type==='script')el.src=url;
    else {el.rel='stylesheet';el.href=url;}
    el.onload=()=>resolve();
    el.onerror=()=>{el.remove();reject(Error('Could not load '+url))};
    document.head.append(el);
  });
}
function terminalAsset(type,name,url){
  const offline=new URLSearchParams(globalThis.location?.search??'').has('local-terminal');
  return asset(type,offline?local(name):url);
}
let library;
export function loadTerminals(){
  return library??=(async()=>{
    // Permit callers to supply the pinned, locally hosted dependencies.
    if(!globalThis.Terminal||!globalThis.FitAddon?.FitAddon){
      await Promise.all([
        terminalAsset('link','xterm.css',XTERM+'/css/xterm.css'),
        (async()=>{
          if(!globalThis.Terminal)await terminalAsset('script','xterm.js',XTERM+'/lib/xterm.js');
          if(!globalThis.FitAddon?.FitAddon)await terminalAsset('script','addon-fit.js',FIT+'/lib/addon-fit.js');
        })()
      ]);
    }
    const Terminal=globalThis.Terminal,FitAddon=globalThis.FitAddon?.FitAddon;
    if(typeof Terminal!=='function'||typeof FitAddon!=='function')
      throw Error('UART terminal library unavailable');
    return {Terminal,FitAddon};
  })();
}

export function installTerminalStyle(){
  const style=document.createElement('style');
  style.textContent=`
.logs.terminal-host{overflow:hidden;overflow-wrap:normal;white-space:normal;padding:5px 7px;border:3px solid #2a455b;border-radius:4px;position:relative;cursor:text}
.logs.terminal-host:focus-within{border-color:#3e91a4}
.terminal-mount{width:100%;height:100%;min-height:0;min-width:0}
.terminal-mount .xterm{height:100%}
.terminal-mount canvas{min-height:0;margin:0;cursor:default;touch-action:auto}
.terminal-mount .xterm-viewport{scrollbar-color:#506d7a transparent}
.uart .terminal-ending{font-size:11px;max-width:76px;padding:3px 4px;letter-spacing:0}
.uart-status{font:11px/1.35 var(--mono);color:#773b13;overflow-wrap:anywhere;margin-top:3px}
.uart-status[hidden]{display:none}
.terminal-host .terminal-loading{color:#8fbdc6;font:12px var(--mono)}

/* Vertical labels; both columns share the height of the readings. */
.averages.period-summary{
  display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  align-items:stretch;
  min-width:0;
  padding:4px 5px;
  margin:0;
  color:#133c60;
  text-align:center;
}
.averages.period-summary div{border-left:0}
.averages.period-summary .summary-column{
  display:grid;
  grid-template-columns:auto minmax(0,1fr);
  align-items:center;
  gap:4px;
  min-width:0;
  padding:0 4px;
}
.averages.period-summary .summary-column+.summary-column{
  border-left:1px solid #9cabb6;
}
.averages.period-summary .summary-label{
  writing-mode:vertical-rl;
  transform:rotate(180deg);
  justify-self:start;
  font:700 10px/1.2 Arial,sans-serif;
  letter-spacing:.2px;
  text-transform:none;
  color:#38556b;
  white-space:nowrap;
}
.averages.period-summary .summary-values{
  display:grid;
  min-width:0;
  justify-items:center;
}
.averages.period-summary .summary-period{
  font:400 10px/1.3 var(--mono);
  color:#38556b;
  overflow-wrap:anywhere;
  margin-top:1px;
}
.averages.period-summary .summary-reading{
  font:700 15px/1.2 var(--mono);
  color:#133c60;
  font-variant-numeric:tabular-nums;
  overflow-wrap:anywhere;
}
.averages.period-summary .summary-total{
  align-self:center;
  justify-self:center;
  max-width:100%;
}
/* Single-channel: plots above a full-width terminal. */
#grid.single article{
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  grid-template-rows:none;
  grid-auto-rows:auto;
  column-gap:5px;
}
#grid.single article>.head,
#grid.single article>.averages,
#grid.single article>aside{grid-column:1/-1;min-width:0}
#grid.single article>section{grid-column:auto;min-width:0}
#grid.single article>section>canvas{height:clamp(145px,21vh,240px)}
#grid.single article>aside{
  grid-row:auto;
  padding:0;
  width:100%;
  display:flex;
  flex-direction:column;
}
#grid.single article>aside>.terminal-host{
  width:100%;
  min-width:0;
  height:clamp(240px,52vh,860px);
  flex:0 0 auto;
}
@media(max-width:800px){
  #grid.single article{grid-template-columns:minmax(0,1fr)}
  #grid.single article>section>canvas{height:clamp(145px,20vh,200px)}
}
`;
  document.head.append(style);
}

// One per channel. All writes are bytes from the UART, never decorated log lines.
export class UartTerminal{
  constructor(host,onBytes,onWarning){
    this.host=host;
    this.mount=document.createElement('div');
    this.mount.className='terminal-mount';
    this.host.append(this.mount);
    this.onBytes=onBytes;this.onWarning=onWarning;
    this.pending=[];this.pendingBytes=0;this.enabled=false;this.ending='CR';
    this.terminal=null;this.fitAddon=null;this.opened=false;
  }
  setup({Terminal,FitAddon}){
    this.terminal=new Terminal({
      fontFamily:'Liberation Mono, Consolas, monospace',fontSize:12,
      lineHeight:1.15,cursorBlink:true,cursorStyle:'block',
      scrollback:4000,convertEol:false,disableStdin:!this.enabled,
      theme:{background:'#0b202e',foreground:'#a6e8ed',cursor:'#a6e8ed',
        selectionBackground:'#2e5768',black:'#0b202e',brightBlack:'#658b9b',
        red:'#ff7676',green:'#adff97',yellow:'#ffdc76',blue:'#77afff',
        magenta:'#e3aafa',cyan:'#85fff2',white:'#e4f1f5'}
    });
    this.fitAddon=new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.onData(data=>{
      if(!this.enabled)return;
      if(data==='\r')data={CR:'\r',LF:'\n',CRLF:'\r\n'}[this.ending]??'\r';
      this.onBytes(new TextEncoder().encode(data));
    });
    this.terminal.onBinary(data=>{
      if(this.enabled)this.onBytes(Uint8Array.from(data,ch=>ch.charCodeAt(0)&255));
    });
    this.observer=new ResizeObserver(()=>this.fit());
    this.observer.observe(this.mount);
    this.fit();
  }
  fit(){
    // xterm.open requires a visible, nonzero-sized container.
    if(!this.terminal||this.mount.clientWidth<10||this.mount.clientHeight<10)return;
    if(!this.opened){
      this.terminal.open(this.mount);
      this.opened=true;
    }
    this.fitAddon.fit();
    if(this.pending.length){
      for(const bytes of this.pending)this.terminal.write(bytes);
      this.pending=[];this.pendingBytes=0;
    }
  }
  setEnabled(on){
    this.enabled=on;
    if(this.terminal)this.terminal.options.disableStdin=!on;
  }
  write(bytes){
    if(!bytes.length)return;
    if(this.opened){this.terminal.write(bytes);return;}
    // Backlog may arrive while the dashboard is waiting for its first snapshot.
    // Device history is 4 KiB/channel; cap pre-open traffic defensively.
    if(this.pendingBytes+bytes.length>65536){
      this.onWarning('Terminal not visible; RX buffer full');
      return;
    }
    this.pending.push(bytes.slice());this.pendingBytes+=bytes.length;
  }
  reset(){
    this.pending=[];this.pendingBytes=0;
    // Queue RIS behind previous output so new-session bytes follow the reset.
    if(this.opened)this.terminal.write('\x1bc');
  }
  clear(){
    this.pending=[];this.pendingBytes=0;
    // Clear visible screen + scrollback without sending anything to the UART.
    if(this.opened)this.terminal.write('\x1b[2J\x1b[3J\x1b[H');
  }
  focus(){if(this.opened)this.terminal.focus()}
}

// Byte queue independent of relay/baud controls. At most one command awaiting
// ACK per channel, and large pastes are split into the protocol's 1024-byte frames.
export class TerminalTx{
  static capacity=65536;
  constructor(send,onError){
    this.send=send;this.onError=onError;this.session=null;
    this.queue=[];this.queued=0;this.running=false;
  }
  reset(session=null){
    this.session=session;this.queue=[];this.queued=0;this.running=false;
    // A previous async pump can still settle; its identity token is invalid.
    this.generation={};
  }
  push(bytes){
    if(!this.session||!bytes.length)return false;
    if(bytes.length>TerminalTx.capacity-this.queued){
      this.onError('UART TX queue full; new input not queued');
      return false;
    }
    this.queue.push(bytes.slice());this.queued+=bytes.length;
    if(!this.running){
      this.running=true;
      const session=this.session,generation=this.generation;
      // Coalesce events in the same JS turn; never wait for physical UART TX.
      queueMicrotask(()=>this.drain(session,generation));
    }
    return true;
  }
  take(){
    const out=new Uint8Array(Math.min(1024,this.queued));
    let offset=0;
    while(offset<out.length){
      const first=this.queue[0],n=Math.min(first.length,out.length-offset);
      out.set(first.subarray(0,n),offset);offset+=n;this.queued-=n;
      if(n===first.length)this.queue.shift();
      else this.queue[0]=first.subarray(n);
    }
    return out;
  }
  async drain(session,generation){
    if(this.session!==session||this.generation!==generation)return;
    try{
      while(this.session===session&&this.generation===generation&&this.queued)
        await this.send(session,this.take());
    }catch(error){
      if(this.session===session&&this.generation===generation){
        this.queue=[];this.queued=0;
        this.onError('UART TX: '+(error?.message??error));
      }
    }finally{
      if(this.session===session&&this.generation===generation)this.running=false;
    }
  }
}
