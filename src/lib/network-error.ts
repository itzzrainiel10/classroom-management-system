/**
 * Turns "the phone couldn't reach the server" errors into a message people can act on.
 *
 * On some mobile-data networks the phone can't look up the server's address (Android shows
 * "java.net.UnknownHostException: Unable to resolve host …supabase.co"), or the connection drops.
 * The server itself is fine, so the steps point at the phone's connection.
 */
const NETWORK = /fetch failed|failed to fetch|network request failed|unknownhost|unable to resolve host|no address associated|enotfound|econnrefused|econnreset|etimedout|timed? ?out|network ?error|internet connection/i;

export const isNetworkError = (message: string | null | undefined) => !!message && NETWORK.test(message);

export const NETWORK_HELP =
  'Can’t reach the CvSU CMS server from this phone. Check your internet: turn mobile data off and on, or switch to Wi-Fi. ' +
  'If it only fails on mobile data, open Settings → Connections (or Network) → Private DNS, choose “Private DNS provider hostname”, type dns.google, then try again.';

/** The same message, or the network help when the phone couldn't reach the server. */
export const friendlyError = (message: string) => (isNetworkError(message) ? NETWORK_HELP : message);
