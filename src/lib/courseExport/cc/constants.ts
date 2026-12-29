/**
 * Constants for IMS Common Cartridge. The export can write 1.1 (default; read by both
 * Moodle and Canvas) or 1.3 (Moodle only has converters for 1.0 and 1.1).
 * Everything that differs between the versions is gathered in `CC_PROFILES`; the import recognises
 * resource types regardless of version.
 */
export const CC_SCHEMA = 'IMS Common Cartridge';

export type CcVersion = '1.1' | '1.3';
export const CC_VERSIONS: readonly CcVersion[] = ['1.1', '1.3'];
export const DEFAULT_CC_VERSION: CcVersion = '1.1';

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const QTI_NS = 'http://www.imsglobal.org/xsd/ims_qtiasiv1p2';

function profile(v: 'v1p1' | 'v1p3', schemaVersion: string) {
  const base = `http://www.imsglobal.org/xsd/imscc${v}`;
  const xsd = `http://www.imsglobal.org/profile/cc/cc${v}`;
  const webLink = `imswl_${v}`;
  return {
    version: schemaVersion,
    ns: {
      manifest: `${base}/imscp_v1p1`,
      lom: `http://ltsc.ieee.org/xsd/imscc${v}/LOM/manifest`,
      xsi: XSI,
      webLink: `${base}/${webLink}`,
      qti: QTI_NS,
    },
    schemaLocation: {
      manifest:
        `${base}/imscp_v1p1 ${xsd}/cc${v}_imscp_v1p2_v1p0.xsd ` +
        `http://ltsc.ieee.org/xsd/imscc${v}/LOM/manifest ${xsd}/LOM/cc${v}_lommanifest_v1p0.xsd`,
      webLink: `${base}/${webLink} ${xsd}/cc${v}_${webLink}.xsd`,
      qti: `${QTI_NS} ${xsd}/cc${v}_qtiasiv1p2p1_v1p0.xsd`,
    },
    /** Resource types (`<resource type="…">`). */
    resourceType: {
      webContent: 'webcontent',
      webLink: `imswl_xmlv${v.replace('v', '')}`,
      assessment: `imsqti_xmlv1p2/imscc_xmlv${v.replace('v', '')}/assessment`,
    },
  };
}

export type CcProfile = ReturnType<typeof profile>;

export const CC_PROFILES: Record<CcVersion, CcProfile> = {
  '1.1': profile('v1p1', '1.1.0'),
  '1.3': profile('v1p3', '1.3.0'),
};

export const CC_MANIFEST_FILE = 'imsmanifest.xml';
export const CC_README_FILE = 'README.html';
/** Web pages and files live under web_resources (relative links: pages → `../assets/…`). */
export const CC_PAGES_DIR = 'web_resources/pages';
export const CC_ASSETS_DIR = 'web_resources/assets';
export const CC_LINKS_DIR = 'links';
export const CC_QUIZ_DIR = 'quizzes';

/** File extension for the package. */
export const CC_EXTENSION = '.imscc';
