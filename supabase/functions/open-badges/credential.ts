/**
 * The badge itself: an OpenBadgeCredential (Open Badges 3.0, 1EdTech) signed as a JWT, section 8.2 of
 * https://www.imsglobal.org/spec/ob/v3p0/. It says no more than the public check of the certificate does:
 * name, course and date. The rest is addresses, ids and fixed text.
 */
import { EMAIL_TEXT } from '../_shared/emailI18n.ts';
import { siteUrlFor } from '../_shared/sitePaths.ts';
import { base64url, sign } from './keys.ts';

export interface BadgeCertificate {
  id: string;
  participant_name: string;
  course_title: string;
  language: string;
  /** YYYY-MM-DD */
  issued_on: string;
  /** null when the course has been deleted. */
  course_id: string | null;
}
export interface Site { siteUrl: string; siteName: string }

/** On the site's own domain, passed on by api/badges.ts. Written into badges for good: never change the paths. */
export const badgesUrl = (siteUrl: string, path: string) => `${siteUrl.replace(/\/+$/, '')}/badges/${path}`;

/** The badge follows the course's language; a language without a pack gives English. */
const textsIn = (language: string) => (Object.hasOwn(EMAIL_TEXT, language) ? EMAIL_TEXT[language] : EMAIL_TEXT.en).badge;

const LANGUAGE = /^[a-z]{2,4}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/;

export function issuerProfile({ siteUrl, siteName }: Site) {
  return { id: badgesUrl(siteUrl, 'issuer'), type: ['Profile'], name: siteName, url: siteUrl };
}

const STOCKHOLM = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' });

/**
 * The certificate has a day in Swedish time (`issued_on` in the database), no time: midnight there, with its
 * offset, so that the badge is valid as soon as the certificate is. The offset is read at 22:00 UTC the day
 * before: midnight or an hour before it in Sweden, and always before the clocks change at 01:00 UTC.
 */
export function startOfDay(day: string): string {
  const before = new Date(Date.parse(`${day}T00:00:00Z`) - 2 * 3_600_000);
  const offset = STOCKHOLM.formatToParts(before).find((p) => p.type === 'timeZoneName')?.value.replace('GMT', '');
  return `${day}T00:00:00${offset}`;
}

export function buildCredential(cert: BadgeCertificate, site: Site) {
  const text = textsIn(cert.language);
  const id = badgesUrl(site.siteUrl, cert.id);
  return {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      'https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json',
      // Defines the type in credentialSchema; without it validators refuse the badge.
      'https://purl.imsglobal.org/spec/ob/v3p0/extensions.json',
    ],
    id,
    type: ['VerifiableCredential', 'OpenBadgeCredential'],
    issuer: issuerProfile(site),
    validFrom: startOfDay(cert.issued_on),
    name: cert.course_title,
    credentialSubject: {
      // The recipient is identified by the certificate only: no email address, not even as a hash.
      id: `urn:uuid:${cert.id}`,
      type: ['AchievementSubject'],
      identifier: [{ type: 'IdentityObject', hashed: false, identityHash: cert.participant_name, identityType: 'name' }],
      achievement: {
        id: cert.course_id ? `urn:uuid:${cert.course_id}` : `${id}#achievement`,
        type: ['Achievement'],
        achievementType: 'CertificateOfCompletion',
        name: cert.course_title,
        description: text.description,
        criteria: { narrative: text.criteria },
        ...(LANGUAGE.test(cert.language) ? { inLanguage: cert.language } : {}),
      },
    },
    evidence: [{ id: siteUrlFor(site.siteUrl, 'certificate', cert.language, cert.id), type: ['Evidence'], name: text.check, narrative: text.checkText }],
    credentialSchema: [{
      id: 'https://purl.imsglobal.org/spec/ob/v3p0/schema/json/ob_v3p0_achievementcredential_schema.json',
      type: '1EdTechJsonSchemaValidator2019',
    }],
  };
}

const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** Compact JWS. The credential is the payload, with the claims the specification requires next to it. */
export async function signBadge(cert: BadgeCertificate, site: Site, signing: { key: CryptoKey; id: string }): Promise<string> {
  const credential = buildCredential(cert, site);
  // Only alg, kid, jwk and typ are allowed. kid is an address that gives the public key.
  const header = { alg: 'RS256', kid: badgesUrl(site.siteUrl, `keys/${signing.id}`), typ: 'JWT' };
  const payload = {
    ...credential,
    iss: credential.issuer.id,
    jti: credential.id,
    sub: credential.credentialSubject.id,
    nbf: Date.parse(credential.validFrom) / 1000,
  };
  const data = `${encode(header)}.${encode(payload)}`;
  return `${data}.${await sign(signing.key, data)}`;
}
