import { env } from '$env/dynamic/public';

/** The site the planner is part of (PUBLIC_SITE_ROOT, e.g. /officein/): its login and its meeting room
 *  page. Empty when the planner runs on its own (development), and the links that need it are hidden. */
export const siteRoot = (): string => {
  const root = (env.PUBLIC_SITE_ROOT ?? '').trim();
  return root ? root.replace(/\/*$/, '/') : '';
};

/** Who is signed in: the site's login answers with the name in a header (nginx, X-Officein-User). */
export async function signedInUser(): Promise<string | null> {
  if (!siteRoot()) return null;
  try {
    const r = await fetch(`${siteRoot()}api/whoami`, { cache: 'no-store', credentials: 'same-origin' });
    return r.ok ? r.headers.get('X-Officein-User') || null : null;
  } catch { return null; }
}

/** Log out of the browser's sign-in: made-up credentials sent to api/logout are refused, so the browser
 *  forgets the real ones and the site asks for the login again (as the site's own page does). */
export function logOut() {
  const root = siteRoot();
  if (!root) return;
  const x = new XMLHttpRequest();
  x.open('GET', `${root}api/logout`, true, 'logout', String(Date.now()));
  x.onloadend = () => { window.location.href = `${root}?signed-out=${Date.now()}`; };
  x.send();
}

/** The meeting room planner (chair filling on a plan image) and, with view 'photo', the room composer
 *  with AI re-furnishing: the site's own page, shown inside the planner's shell. */
export const meetingPageUrl = (view: 'plan' | 'photo' = 'plan'): string =>
  siteRoot() ? `${siteRoot()}meeting.html?embed=1${view === 'photo' ? '#photo' : ''}` : '';

/** The realistic (AI) walkthrough service, if this site has one. */
export const aiVideoEndpoint = (): string => (env.PUBLIC_AI_VIDEO_ENDPOINT ?? '').replace(/\/+$/, '');
