// Notifications created by the original Django code carry server-side URLs; translate them to React routes.
export function mapLink(link) {
  if (!link) return null;
  let m;
  if ((m = link.match(/^\/orders\/(\d+)\/(?:receipt|passport-receipt)\/?$/))) return `/orders/${m[1]}`;
  if ((m = link.match(/^\/payments\/order\/(\d+)\/?$/))) return `/orders/${m[1]}/pay`;
  if (/^\/payments\/admin\/approve/.test(link)) return '/admin/payments';
  if (/^\/finances\/agent-earnings\/?$/.test(link)) return '/earnings';
  if (/^\/referrals\//.test(link)) return '/referrals';
  if ((m = link.match(/^\/documents\/(\d+)\/?$/))) return `/documents/${m[1]}`;
  return link;
}
