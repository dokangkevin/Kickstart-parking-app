import Link from "next/link";

export default function ComingSoon(){return <main className="coming-soon"><div className="coming-soon-card"><Link className="brand" href="/coming-soon">Vacante<span>.</span></Link><span className="eyebrow">Private preview</span><h1>Vancouver parking,<br/>opening soon.</h1><p>Vacante is preparing a trusted marketplace for verified commercial parking spaces.</p><Link className="button" href="/auth">Administrator sign in</Link><small>Payments remain simulated during the private launch.</small></div></main>}
