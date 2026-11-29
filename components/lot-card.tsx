"use client";
import Image from "next/image"; import Link from "next/link"; import { Heart, MapPin, ShieldCheck, Star } from "lucide-react";
import { Lot } from "@/lib/types"; import { useApp } from "@/lib/store";
export function LotCard({lot,hours=3,selected=false,onSelect}:{lot:Lot;hours?:number;selected?:boolean;onSelect?:()=>void}){
 const {favorites,toggleFavorite,role,setRole}=useApp(); const fav=favorites.includes(lot.id);
 const favorite=(e:React.MouseEvent)=>{e.preventDefault();e.stopPropagation();if(role==="guest"){setRole("driver");return}toggleFavorite(lot.id)};
 return <Link href={`/parking/${lot.id}?hours=${hours}`} className={selected?"lot-card selected":"lot-card"} onMouseEnter={onSelect} onFocus={onSelect}>
  <div className="lot-img"><Image src={lot.image} alt={`${lot.name} demonstration parking`} fill sizes="220px"/><button className={fav?"favorite active":"favorite"} onClick={favorite} aria-label="Save parking"><Heart fill={fav?"currentColor":"none"}/></button></div>
  <div className="lot-body"><div className="lot-top"><span className="eyebrow">{lot.category} · {lot.neighborhood}</span>{lot.verified&&<ShieldCheck aria-label="Verified"/>}</div><h3>{lot.name}</h3><p><MapPin/> {lot.address.replace(", Vancouver, BC","")}</p><div className="card-rating">{lot.rating?<><Star fill="currentColor"/><strong>{lot.rating.toFixed(1)}</strong><span>({lot.reviewCount})</span></>:<span>New Listing</span>}<i/>{lot.available} spaces</div><div className="tags"><span>{lot.covered?"Covered":"Outdoor"}</span><span>{lot.gated?"Gated":"Ungated"}</span></div>
  <div className="lot-bottom"><div><strong>~{Math.max(2,Math.round(Math.abs(lot.lat-49.282)*500))} min</strong><small>estimated walk</small></div><div className="price"><strong>CA${lot.price.toFixed(2)}</strong><small>/ hour · CA${(lot.price*hours).toFixed(2)} total</small></div></div></div>
 </Link>
}
