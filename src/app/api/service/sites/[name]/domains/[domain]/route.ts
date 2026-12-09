import { NextRequest, NextResponse } from 'next/server';
import { listDomains, releaseDomainDns, removeDomain, syncSite } from '@/lib/custom-domains';
import { domainError } from '@/lib/custom-domains-http';
import { portForService } from '@/lib/routes';
import { assertName, ValidationError } from '@/lib/validate';

// Service API: detach a domain and drop it from Traefik in the same step.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ name: string; domain: string }> }) {
  try {
    const { name: rawName, domain } = await params;
    const name = assertName(rawName);
    const port = await portForService(name);
    if (!port) throw new ValidationError(`"${name}" is not a registered static site`);
    const before = listDomains(name).map((d) => d.domain);
    removeDomain(name, decodeURIComponent(domain));
    const left = new Set(listDomains(name).map((d) => d.domain));
    const result = await syncSite(name, port);
    for (const d of before) if (!left.has(d)) await releaseDomainDns(d);
    return NextResponse.json(result);
  } catch (e) {
    return domainError(e);
  }
}
