import { COMPANY_INFO } from "@workspace/tabyan-domain";

/** The operating company's details at the foot of the public pages: copyright, address, phone, email. */
export default function CompanyFooterInfo({ className = "" }: { className?: string }) {
  const link = "underline-offset-4 hover:text-burgundy hover:underline dark:hover:text-gold";
  return (
    <div className={`space-y-1.5 text-center font-readex text-xs leading-relaxed text-muted-foreground/80 ${className}`}>
      <p dir="ltr">{COMPANY_INFO.copyright}</p>
      <p dir="ltr">Address: {COMPANY_INFO.address}</p>
      <p dir="ltr" className="flex flex-wrap items-center justify-center gap-x-2">
        <span>Phone: <a href={COMPANY_INFO.phoneHref} className={link}>{COMPANY_INFO.displayPhone}</a></span>
        <span aria-hidden>|</span>
        <span>Email: <a href={COMPANY_INFO.emailHref} className={link}>{COMPANY_INFO.email}</a></span>
      </p>
    </div>
  );
}
