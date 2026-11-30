import { Lot } from "./types";

const photos = ["/parking/entrance.jpg","/parking/overview.jpg","/parking/spaces.jpg"];
const raw = [
  ["Harbour Health Parking","Medical office","1285 W Pender St","Coal Harbour",49.2885,-123.1227,2.45,18,12,true,true,true],
  ["Yaletown Studio Lot","Corporate office","1055 Mainland St","Yaletown",49.2755,-123.1192,2.10,12,7,true,true,false],
  ["Gastown Works Parking","Corporate office","318 Water St","Gastown",49.2846,-123.1089,1.85,14,9,false,false,false],
  ["Burrard Dental Lot","Dental clinic","1180 Burrard St","Downtown",49.2791,-123.1283,2.75,10,6,true,false,true],
  ["West End Wellness","Spa","1720 Davie St","West End",49.2870,-123.1407,2.25,8,5,false,false,false],
  ["Kitsilano Commerce Lot","Retail","2184 W 4th Ave","Kitsilano",49.2682,-123.1549,1.75,16,11,false,false,true],
  ["Broadway Clinic Parking","Medical office","888 W Broadway","Fairview",49.2636,-123.1232,2.05,20,14,true,true,true],
  ["Olympic Village Offices","Corporate office","1650 Manitoba St","Olympic Village",49.2712,-123.1064,2.35,22,16,true,true,false],
  ["Main Street Collective","Retail","2420 Main St","Mount Pleasant",49.2639,-123.1003,1.65,9,4,false,false,false],
  ["Commercial Drive Dental","Dental clinic","1625 Commercial Dr","Commercial Drive",49.2715,-123.0696,1.55,11,8,false,false,true],
  ["Pacific Centre Annex","Bank","701 W Georgia St","Downtown",49.2830,-123.1192,3.65,26,9,true,true,true],
  ["Robson Business Centre","Corporate office","1155 Robson St","Downtown",49.2855,-123.1268,3.20,15,5,true,true,false],
  ["Cambie Health Lot","Medical office","555 W 12th Ave","Fairview",49.2609,-123.1166,2.30,13,9,false,false,true],
  ["Granville Night Lot","Restaurant","1450 Granville St","Downtown",49.2753,-123.1290,3.10,17,13,true,true,false],
  ["False Creek Workspace","Corporate office","1385 W 6th Ave","Fairview",49.2667,-123.1351,1.95,10,7,false,false,false],
  ["Jericho Retail Parking","Retail","3300 W Broadway","Kitsilano",49.2643,-123.1765,1.50,18,15,false,false,true],
  ["Chinatown Care Centre","Medical office","188 E Pender St","Downtown",49.2802,-123.0999,1.70,12,8,false,true,true],
  ["Davie Village Offices","Corporate office","1230 Davie St","West End",49.2814,-123.1347,2.20,14,10,true,false,false],
  ["Terminal Avenue Works","Corporate office","887 Great Northern Way","Mount Pleasant",49.2665,-123.0861,1.80,24,18,false,false,false],
  ["Arbutus Professional Lot","Dental clinic","2025 W Broadway","Kitsilano",49.2638,-123.1505,1.90,10,6,false,false,true],
  ["Waterfront Commerce Lot","Bank","375 Water St","Gastown",49.2853,-123.1100,3.85,20,7,true,true,true],
  ["Denman Wellness Parking","Spa","1030 Denman St","West End",49.2892,-123.1386,2.15,8,3,false,false,false],
  ["Mount Pleasant Medical","Medical office","3010 Main St","Mount Pleasant",49.2581,-123.1005,1.85,15,12,false,false,true],
  ["East Broadway Offices","Corporate office","1455 E Broadway","Commercial Drive",49.2625,-123.0743,1.60,17,13,false,true,false],
  ["Beach District Studios","Corporate office","1370 Richards St","Yaletown",49.2730,-123.1272,2.60,12,8,true,true,true],
] as const;

export const seedLots: Lot[] = raw.map((r, i) => ({
  id: `lot-${i + 1}`, name: r[0], category: r[1], address: `${r[2]}, Vancouver, BC`, neighborhood: r[3], lat: r[4], lng: r[5],
  price: r[6], previousPrice: Math.max(1.5, Number(r[6]) - .2), capacity: r[7], available: r[8], covered: r[9], gated: r[10], accessible: r[11],
  verified: true, published: true, image: photos[i % photos.length], photos:[photos[i%3],photos[(i+1)%3],photos[(i+2)%3],photos[i%3],photos[(i+1)%3]], lighting:i%5!==0, rating:i%7===0?null:Number((4.1+(i%8)*.1).toFixed(1)), reviewCount:i%7===0?0:8+(i*7)%64, demand: i % 4 === 0 ? "High" : i % 3 === 0 ? "Low" : "Moderate", pricingSource: "Fallback",
  description: "A secure commercial parking lot made available outside normal business hours. Reserve a guaranteed space—no need to find a numbered stall.",
  instructions: "Enter from the lane, follow Vacante signs, and park in any space marked for visitor use.",
  privateInstructions: r[10] ? "Your permit includes a temporary gate access code: 4821#. Do not share it." : "Display your digital permit if requested.",
  hours: "Weekdays 5:30 PM–8:30 AM · Weekends all day",
  operatingHours:[0,6].map(weekday=>({weekday,opensAt:"",closesAt:"",isClosed:true})).concat([1,2,3,4,5].map(weekday=>({weekday,opensAt:"09:00",closesAt:"17:00",isClosed:false}))).sort((a,b)=>a.weekday-b.weekday),
  accessibleSpaces:r[11]?1:0,heightRestriction:"2.1 m",vehicleRestrictions:"Standard passenger vehicles",parkingRules:"Park only in designated Vacante visitor areas. No vehicle storage, repairs, or blocking access lanes.",availabilityKnown:true,
}));
