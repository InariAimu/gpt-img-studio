import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type PreviewSize = 'normal' | 'large' | 'xlarge';
const heights: Record<PreviewSize,number> = {normal:150,large:225,xlarge:300};
const gap=4;
type WallItem = { id: string; width?: number; height?: number };
const ratio = ({ width = 0, height = 0 }: WallItem) => width > 0 && height > 0 ? width / height : 1;

export default function PhotoWall<T extends WallItem>({items,size,renderItem}:{items:T[];size:PreviewSize;renderItem:(item:T)=>ReactNode}) {
  const container=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  useLayoutEffect(()=>{
    const node=container.current;
    if(!node)return;
    const observer=new ResizeObserver(entries=>setWidth(Math.floor(entries[0].contentRect.width)));
    observer.observe(node);
    return()=>observer.disconnect();
  },[]);
  const rows:{items:T[];height:number}[]=[];
  const target=heights[size];
  let pending:T[]=[],totalRatio=0;
  function flush(last=false){
    if(!pending.length)return;
    const fitted=(width-gap*(pending.length-1))/totalRatio;
    rows.push({items:pending,height:last?Math.min(target,fitted):fitted});
    pending=[];totalRatio=0;
  }
  if(width>0){
    for(const item of items){
      const nextRatio=totalRatio+ratio(item);
      const nextHeight=(width-gap*pending.length)/nextRatio;
      const currentHeight=pending.length?(width-gap*(pending.length-1))/totalRatio:Infinity;
      // Choose the row break closest to the requested height, keeping source order.
      if(pending.length&&nextHeight<target&&Math.abs(currentHeight-target)<Math.abs(nextHeight-target))flush();
      pending.push(item);totalRatio+=ratio(item);
      if(totalRatio*target+gap*(pending.length-1)>=width)flush();
    }
    flush(true);
  }
  return <div className="photo-wall" ref={container}>{rows.map(row=><div className="photo-wall-row" key={row.items[0].id} style={{height:row.height}}>{row.items.map(item=><div className="photo-wall-cell" key={item.id} style={{width:row.height*ratio(item)}}>{renderItem(item)}</div>)}</div>)}</div>;
}
