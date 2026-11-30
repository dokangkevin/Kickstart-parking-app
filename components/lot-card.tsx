"use client";
import Image from "next/image"; import Link from "next/link"; import { useRouter } from "next/navigation"; import { Heart, MapPin, ShieldCheck, Star } from "lucide-react";
import { Lot } from "@/lib/types"; import { useApp } from "@/lib/store";
export function LotCard({lot,hours=3,selected=false,onSelect,distanceKm,walkMinutes,remaining,searchParams}:{lot:Lot;hours?:number;selected?:boolean;onSelect?:()=>void;distanceKm?:number;walkMinutes?:number;remaining?:number;searchParams?:string}){
 const {favorites,toggleFavorite,role,setRole,dataMode}=useApp();const router=useRouter(); const fav=favorites.includes(lot.id);
 const favorite=(e:React.MouseEvent)=>{e.preventDefault();e.stopPropagation();if(role==="guest"){if(dataMode==="supabase")router.push("/auth");else setRole("driver");return}toggleFavorite(lot.id)};
 return <Link href={`/parking/${lot.id}?${searchParams||`hours=${hours}`}`} className={selected?"lot-card selected":"lot-card"} onMouseEnter={onSelect} onFocus={onSelect}>
  <div className="lot-img"><Image src={lot.image} alt={`${lot.name} parking`} fill sizes="220px"/><button className={fav?"favorite active":"favorite"} onClick={favorite} aria-label="Save parking"><Heart fill={fav?"currentColor":"none"}/></button></div>
  <div className="lot-body"><div className="lot-top"><span className="eyebrow">{lot.category} · {lot.neighborhood}</span>{lot.verified&&<ShieldCheck aria-label="Verified"/>}</div><h3>{lot.name}</h3><p><MapPin/> {lot.address.replace(", Vancouver, BC","")}</p><div className="card-rating">{lot.rating?<><Star fill="currentColor"/><strong>{lot.rating.toFixed(1)}</strong><span>({lot.reviewCount})</span></>:<span>New Listing</span>}<i/>{remaining??lot.available} spaces for this time</div><div className="tags"><span>{lot.covered?"Covered":"Outdoor"}</span><span>{lot.gated?"Gated":"Ungated"}</span></div>
  <div className="lot-bottom"><div><strong>~{walkMinutes??2} min</strong><small>estimated walk{distanceKm!==undefined?` · ${distanceKm.toFixed(1)} km`:""}</small></div><div className="price"><strong>CA${lot.price.toFixed(2)}</strong><small>/ hour · CA${(lot.price*hours).toFixed(2)} total</small></div></div></div>
 </Link>
}
