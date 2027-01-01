// USBMaestro v1 framing, PAC1944 snapshot v3. One claimed vendor interface and one bulk pair.
export const config={
  // Composite USB device: reset interface 0, Maestro interface 1, CDC interfaces 2–9.
  vendorId:0x2E8A, productId:0x000A, interfaceNumber:1, configuration:1,
  endpoint:1, readSize:4096
};
export const K={poll:1,relay:2,baud:3,tx:4,connect:5,measurements:129,rx:130,ack:131,error:132,connected:133};
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const errors=['','FORMAT','CHANNEL','VALUE','UNSUPPORTED','BUSY','IO','TIMEOUT'];
function channel(ch){if(!Number.isInteger(ch)||ch<1||ch>4)throw RangeError('Channel must be 1..4')}
export function frame(type,ch,id,payload=new Uint8Array()){
  if(payload.length>1024)throw RangeError('Maximum payload is 1024 bytes');
  const bytes=new Uint8Array(8+payload.length),d=view(bytes);
  bytes.set([0x55,0x4d,type,ch]);d.setUint16(4,id,true);d.setUint16(6,payload.length,true);
  bytes.set(payload,8);return bytes;
}
export class Decoder{
  buf=new Uint8Array(1032);used=0;total=8;
  feed(bytes,emit){
    for(const b of bytes){
      if(this.used===0&&b!==0x55)continue;
      if(this.used===1&&b!==0x4d){this.used=b===0x55?1:0;continue}
      this.buf[this.used++]=b;
      if(this.used===8){
        this.total=8+view(this.buf).getUint16(6,true);
        if(this.total>1032)throw Error('Oversized device frame');
      }
      if(this.used===this.total){
        const body=this.buf.slice(8,this.total);
        this.used=0;this.total=8;
        emit(this.buf[2],this.buf[3],view(this.buf).getUint16(4,true),body);
      }
    }
  }
}
// Unipolar PAC1944 VPOWER accumulation at 1024 SPS. Preserve integer precision
// through rounding to the nearest micro-watt-hour, even beyond 2^53 counts.
const countsDenominator=(1n<<30n)*1024n*3600n;
export function energyWh(vacc){
  const microWh=(vacc*90_000_000n+countsDenominator/2n)/countsDenominator;
  return String(microWh/1_000_000n)+'.'+String(microWh%1_000_000n).padStart(6,'0');
}
// Both counters must describe the same accumulation interval. Convert only
// the differences to Number so small increments survive large lifetime totals.
export function averageWatts(prev,row){
  if(!prev?.valid || !row.valid || row.ch!==prev.ch)return NaN;
  const n=row.sample_count-prev.sample_count;
  const sum=row.vacc-prev.vacc;
  if(n<=0n || sum<0n || sum>n*0x3fffffffn)return NaN;
  return Number(sum)/Number(n)*(90/2**30);
}
function snapshot(bytes){
  if(bytes.length!==98||bytes[0]!==3||bytes[1]!==4)throw Error('Expected PAC1944 snapshot v3 (98-byte payload)');
  const d=view(bytes),ms=d.getUint32(2,true),sample_count=d.getBigUint64(6,true);
  return Array.from({length:4},(_,i)=>{
    const p=14+i*21,flags=bytes[p];
    if(flags&~3)throw Error('Unknown measurement flags');
    const voltageRaw=d.getUint16(p+5,true),currentRaw=d.getUint16(p+7,true);
    const volts=voltageRaw*9/65536,amps=currentRaw*10/65536;
    return {ch:i+1,ms,sample_count,on:!!(flags&1),valid:!!(flags&2),baud:d.getUint32(p+1,true),
      voltageRaw,currentRaw,volts,amps,
      vacc:d.getBigUint64(p+9,true),uart_rx_dropped:d.getUint32(p+17,true)};
  });
}
function maestroInterface(configuration){
  const iface=configuration?.interfaces.find(i=>i.interfaceNumber===config.interfaceNumber);
  const alt=iface?.alternates.find(a=>a.alternateSetting===0);
  if(alt?.interfaceClass===255 && alt.interfaceSubclass===0 && alt.interfaceProtocol===0 &&
     ['in','out'].every(dir=>alt.endpoints.some(e=>e.direction===dir &&
       e.type==='bulk' && e.endpointNumber===config.endpoint && e.packetSize===64)))return iface;
}

export class USBMaestro{
  static matches(dev){
    return (config.vendorId===null||dev.vendorId===config.vendorId) &&
      (config.productId===null||dev.productId===config.productId) &&
      !!maestroInterface(dev.configurations?.find(c=>c.configurationValue===config.configuration));
  }
  static async authorized(preferred){
    const devices=(await navigator.usb.getDevices()).filter(USBMaestro.matches);
    if(devices.length===1)return devices[0];
    const matches=devices.filter(d=>preferred && d.serialNumber===preferred);
    return matches.length===1?matches[0]:null;
  }
  static async connect(onRx,authorizedDevice=null){
    const filter={classCode:255,subclassCode:0,protocolCode:0};
    if(config.vendorId!==null)filter.vendorId=config.vendorId;
    if(config.productId!==null)filter.productId=config.productId;
    const dev=authorizedDevice??await navigator.usb.requestDevice({filters:[filter]});
    try{
      await dev.open();
      if(dev.configuration?.configurationValue!==config.configuration)
        await dev.selectConfiguration(config.configuration);
      const iface=maestroInterface(dev.configuration);
      if(!iface)
        throw Error('Expected USBMaestro vendor interface with 64-byte EP1 IN and OUT');
      await dev.claimInterface(config.interfaceNumber);
      if(iface.alternate?.alternateSetting)await dev.selectAlternateInterface(config.interfaceNumber,0);
      return new USBMaestro(dev,onRx);
    }catch(e){if(dev.opened)await dev.close().catch(()=>{});throw e}
  }
  baseline=new Array(4);
  sessionReady=false;firstPoll=null;
  pending=new Map();seq=0;closed=false;writes=Promise.resolve();
  constructor(dev,onRx=()=>{}){
    this.dev=dev;this.onRx=onRx;this.task=this.read();
  }
  fail(e){
    if(this.closed)return;
    this.closed=true;this.failure=e;
    for(const item of this.pending.values())item.finish(e);
    this.closing=this.dev.close().catch(()=>{});
  }
  async close(){
    this.fail(Error('Device closed'));
    await this.closing;
  }
  async read(){
    const decoder=new Decoder();
    try{
      while(!this.closed){
        const {status,data}=await this.dev.transferIn(config.endpoint,config.readSize);
        if(this.closed)break;
        if(status!=='ok'||!data)throw Error('Bulk IN: '+status);
        decoder.feed(new Uint8Array(data.buffer,data.byteOffset,data.byteLength),
          (op,ch,id,b)=>this.receive(op,ch,id,b));
      }
    }catch(e){this.fail(e)}
  }
  receive(op,ch,id,b){
    if(op===K.rx){
      channel(ch);
      if(id||!b.length)throw Error('Invalid UART RX frame');
      // A new connection gets its UART history after the empty Connected reply.
      // Ignore residual RX from a prior session before that boundary.
      if(this.sessionReady)this.onRx(ch,b);return;
    }
    if(!id)throw Error('Invalid reply sequence');
    const req=this.pending.get(id);
    if(!req)return;
    if(ch!==req.ch)throw Error('Mismatched reply channel');
    const d=view(b);
    if(op===K.error&&b.length===3){
      const err=Error(errors[b[0]]||'Device error');
      err.code=b[0];err.accepted=d.getUint16(1,true);
      if(err.code===7)err.message+=': '+err.accepted+' bytes accepted, delivery uncertain';
      return req.finish(err);
    }
    if(req.op===K.connect&&op===K.connected){
      if(b.length!==0)throw Error('Expected empty Connected reply; update USBMaestro firmware');
      // Set synchronously: RX frames may follow in the same USB transfer.
      this.sessionReady=true;
      return req.finish(null);
    }
    if(req.op===K.poll&&op===K.measurements){
      const rows=snapshot(b);
      for(const row of rows){
        const prev=this.baseline[row.ch-1];
        row.watts=averageWatts(prev,row);
        this.baseline[row.ch-1]=row.valid
          ? {ch:row.ch,valid:true,sample_count:row.sample_count,vacc:row.vacc}
          : undefined;
      }
      return req.finish(null,rows);
    }
    if(req.op===K.poll||req.op===K.connect||op!==K.ack||b.length!==5||b[0]!==req.op||
        d.getUint32(1,true)!==req.expected)throw Error('Invalid USBMaestro acknowledgement');
    req.finish(null,req.expected);
  }
  request(op,ch,payload,expected,timeoutMs=3000){
    if(this.closed)return Promise.reject(this.failure);
    if(this.pending.size>=32)return Promise.reject(Error('Too many commands'));
    do{this.seq=this.seq%65535+1}while(this.pending.has(this.seq));
    const id=this.seq,bytes=frame(op,ch,id,payload);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.fail(Error('USB timeout. Outcome unknown. Reconnect to resync.')),timeoutMs);
      const finish=(e,v)=>{clearTimeout(timer);this.pending.delete(id);if(e)reject(e);else resolve(v)};
      this.pending.set(id,{op,ch,expected,finish});
      this.writes=this.writes.then(async()=>{
        if(this.closed)return;
        const r=await this.dev.transferOut(config.endpoint,bytes);
        if(r.status!=='ok'||r.bytesWritten!==bytes.length)throw Error('Incomplete bulk OUT');
      }).catch(e=>this.fail(e));
    });
  }
  poll(){
    if(this.firstPoll)return this.firstPoll;
    if(this.sessionReady)return this.request(K.poll,0);
    // App starts polling once its RX callback and log views are installed.
    // Allow time to drain the retained UART backlog before the first snapshot.
    const startupTimeoutMs=30000;
    return this.firstPoll=(this.request(K.connect,0,undefined,undefined,startupTimeoutMs)
      .then(()=>this.request(K.poll,0,undefined,undefined,startupTimeoutMs))
      .finally(()=>{this.firstPoll=null}));
  }
  relay(ch,on){
    channel(ch);if(typeof on!=='boolean')throw TypeError('Expected boolean');
    return this.request(K.relay,ch,Uint8Array.of(Number(on)),Number(on)).then(Boolean);
  }
  baud(ch,rate){
    channel(ch);if(!Number.isInteger(rate)||rate<1||rate>4294967295)throw RangeError('Invalid baud');
    const b=new Uint8Array(4);view(b).setUint32(0,rate,true);
    return this.request(K.baud,ch,b,rate);
  }
  tx(ch,bytes){
    channel(ch);if(typeof bytes==='string')bytes=new TextEncoder().encode(bytes);
    if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>1024)throw RangeError('Send 1..1024 bytes');
    return this.request(K.tx,ch,bytes,bytes.length);
  }
}