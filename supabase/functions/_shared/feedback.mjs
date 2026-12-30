/**
 * Checks for bug and idea reports. The contract is in cursor-sites-shared/feedback/FEEDBACK_REPORT.md.
 * Each function returns { problem } with a message for the person, or the tidied values.
 */
const KINDS = ['bug', 'idea'];
const STATUSES = ['new', 'planned', 'done', 'declined', 'duplicate'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_DESCRIPTION = 5000;
const MAX_PAGE_TEXT = 60_000;
const MAX_CONTEXT = 30_000;
export const MAX_IMAGES = 3;

/** Parts of an address that let someone in, or name them. `family` is a family's private link. */
const SECRET_PARAMS = ['invite', 'code', 'token', 'reset', 'handle', 'family', 'sessiontoken', 'password'];

const text = (value, most) => String(value ?? '').replaceAll('\0', '').trim().slice(0, most);
const optional = (value, most) => text(value, most) || null;

export function cleanUrl(value) {
  try {
    const url = new URL(text(value, 2000));
    if (!/^https?:$/.test(url.protocol)) return null;
    for (const key of [...url.searchParams.keys()]) if (SECRET_PARAMS.includes(key.toLowerCase())) url.searchParams.delete(key);
    return url.toString();
  } catch {
    return null;
  }
}

function kindAndDescription(body) {
  if (!KINDS.includes(body.kind)) return { problem: 'Choose Bug or Idea' };
  if (!text(body.description)) return { problem: 'Describe the bug or idea' };
  if (text(body.description).length > MAX_DESCRIPTION) return { problem: `The description is too long (${MAX_DESCRIPTION} characters at most)` };
  return { kind: body.kind, description: text(body.description) };
}

export function checkReport(body) {
  const main = kindAndDescription(body);
  if (main.problem) return main;
  const given = body.context && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : {};
  const json = JSON.stringify(given).replaceAll('\\u0000', '');
  if (json.length > MAX_CONTEXT) return { problem: 'Too much is filled in on this page. Untick "What\'s filled in" and send it again' };
  if (Array.isArray(body.images) && body.images.length > MAX_IMAGES) return { problem: `${MAX_IMAGES} pictures at most` };
  return {
    report: {
      ...main, page: optional(body.page, 60), url: cleanUrl(body.url), appVersion: optional(body.appVersion, 60),
      context: JSON.parse(json), pageText: optional(body.pageText, MAX_PAGE_TEXT),
    },
  };
}

/** Which reports to list. */
export function checkList(body) {
  const status = body.status && body.status !== 'all' ? body.status : null;
  if (status && !STATUSES.includes(status)) return { problem: 'That status is not valid' };
  const before = body.before && !Number.isNaN(Date.parse(body.before)) ? String(body.before) : null;
  return { list: { status, before, mine: body.mine === true, limit: Math.floor(Number(body.limit)) || 50 } };
}

export const isId = (value) => UUID.test(String(value ?? ''));

/** A review: a part left out keeps its value. */
export function checkReview(body) {
  if ('status' in body && !STATUSES.includes(body.status)) return { problem: 'That status is not valid' };
  const review = {};
  if ('status' in body) review.status = body.status;
  if ('reviewNote' in body) review.reviewNote = optional(body.reviewNote, 2000);
  if ('planRef' in body) review.planRef = optional(body.planRef, 300);
  if (body.duplicateOf) {
    if (!isId(body.duplicateOf)) return { problem: 'That is not a report ID' };
    review.duplicateOf = body.duplicateOf;
  }
  return { review };
}

/** A correction, given how many pictures the report has now. The pictures themselves are checked by the API. */
export function checkEdit(body, imageCount) {
  const edit = {};
  if ('kind' in body || 'description' in body) {
    const main = kindAndDescription({ kind: 'bug', description: 'x', ...body });
    if (main.problem) return main;
    if ('kind' in body) edit.kind = main.kind;
    if ('description' in body) edit.description = main.description;
  }
  const replace = Array.isArray(body.images) ? body.images : [];
  const add = Array.isArray(body.addImages) ? body.addImages : [];
  const places = replace.map((x) => x?.index);
  if (places.some((n) => !Number.isInteger(n) || n < 0 || n >= imageCount) || new Set(places).size < places.length) {
    return { problem: 'That picture is not part of this report' };
  }
  if (imageCount + add.length > MAX_IMAGES) return { problem: `${MAX_IMAGES} pictures at most` };
  return { edit, replace, add };
}
