// Device time in half-seconds. Leave room for poll jitter and the left boundary.
export const DAY=172800;
export class History {
  constructor(capacity=180000){
    this.capacity=capacity;
    this.time=new Float64Array(capacity);
    this.series=[new Float32Array(capacity),new Float64Array(capacity),new Float32Array(capacity)];
    this.clear();
  }
  clear(){this.first=this.next=0}
  index(t){
    let l=this.first,r=this.next;
    while(l<r){
      const m=Math.floor((l+r)/2);
      if(this.time[m%this.capacity]<t)l=m+1;else r=m;
    }
    return l;
  }
  push(t,row){
    const n=this.capacity;
    if(this.next && t<=this.time[(this.next-1)%n])return;
    const k=this.next++%n;
    this.time[k]=t;
    this.series[0][k]=row.valid?row.volts:NaN;
    this.series[1][k]=row.valid?row.watts:NaN;
    this.series[2][k]=row.valid?row.amps*1000:NaN;
    this.first=Math.max(this.first,this.next-n);
    while(this.first+1<this.next && this.time[(this.first+1)%n]<=t-DAY)this.first++;
  }
  summary(start,end){
    const n=this.capacity,[,power,current]=this.series;
    let covered=0,work=0,charge=0;
    for(let i=Math.max(this.first+1,this.index(start));i<this.next;i++){
      const k=i%n,j=(i-1)%n,a=this.time[j],b=this.time[k];
      if(a>=end)break;
      if(!Number.isFinite(power[k]+current[j]+current[k]))continue;
      const left=Math.max(a,start),right=Math.min(b,end),dt=right-left;
      if(dt<=0)continue;
      // Power is the VACC delta over (a,b]. Current is linearly interpolated.
      const mid=((left-a)+(right-a))/(2*(b-a));
      charge+=dt*(current[j]+mid*(current[k]-current[j]));
      work+=dt*power[k];
      covered+=dt;
    }
    return {covered,ma:charge/covered,watts:work/covered,wh:covered?work/7200:NaN};
  }
  // Keep the extrema per pixel so brief peaks survive a 24-hour overview.
  plot(metric,start,end,width){
    const low=new Float64Array(width+1).fill(Infinity);
    const high=new Float64Array(width+1).fill(-Infinity);
    const breaks=new Set();
    const values=this.series[metric],n=this.capacity;
    let lo=Infinity,hi=-Infinity,last=NaN,lastX,previous=-1;
    for(let i=this.index(start);i<this.next;i++){
      const k=i%n,t=this.time[k];
      if(t>end)break;
      const v=values[k],x=Math.round((t-start)*width/(end-start));
      if(!Number.isFinite(v)){previous=-1;continue}
      low[x]=Math.min(low[x],v);high[x]=Math.max(high[x],v);
      lo=Math.min(lo,v);hi=Math.max(hi,v);
      last=v;lastX=x;
      if(previous<0)breaks.add(x);
      previous=x;
    }
    return {low,high,lo,hi,last,lastX,breaks};
  }
}
