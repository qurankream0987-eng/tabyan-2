# DNS records for tibyanquran.com (before moving to Namecheap)

Captured 2026-11-23 from public DNS (dns.google). Registrar: Replit (name.com, nameservers ns1cny/ns2ckr/ns3jkl/ns4hny.name.com).
Copy every row below into Namecheap's Advanced DNS before switching nameservers.

| Type  | Host                 | Value                                                                              | Purpose                    |
|-------|----------------------|------------------------------------------------------------------------------------|----------------------------|
| A     | @                    | 34.111.179.208                                                                     | Root → Replit proxy        |
| CNAME | www                  | s969k07l.up.railway.app                                                            | www → Railway              |
| TXT   | @                    | replit-verify=a29fc560-42f6-4856-9497-d2f2860cbc29                                 | Replit domain verification |
| TXT   | @                    | v=spf1 include:spf.improvmx.com ~all                                               | SPF (ImprovMX email)       |
| MX    | @ (priority 10)      | mx1.improvmx.com                                                                   | Email forwarding           |
| MX    | @ (priority 10)      | mx2.improvmx.com                                                                   | Email forwarding           |
| TXT   | _dmarc               | v=DMARC1; p=reject; sp=reject; pct=100;                                            | DMARC                      |
| CNAME | clerk                | frontend-api.clerk.services                                                        | Clerk auth                 |
| CNAME | accounts             | accounts.clerk.services                                                            | Clerk accounts             |
| CNAME | clkmail              | mail.djhrzns094t6.clerk.services                                                   | Clerk email                |
| CNAME | clk._domainkey       | dkim1.djhrzns094t6.clerk.services                                                  | Clerk DKIM                 |
| CNAME | clk2._domainkey      | dkim2.djhrzns094t6.clerk.services                                                  | Clerk DKIM                 |
| TXT   | _railway-verify      | railway-verify=25d45b8a1f11450b276c033a5d94e28012d26c8524a823b65006e10e45806ed3     | Railway verification       |
| TXT   | _railway-verify.www  | railway-verify=7389f5e002969b1107863fabf09bb0bd7d9d970ceb7f7b23c0bfac57dc07f70d     | Railway verification (www) |

No AAAA or CAA records exist. Only the names above were queried; any other subdomain would not show here,
so compare against the full list in Replit's DNS Records panel before the switch.
