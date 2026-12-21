'use strict';
const {randomBytes} = require('node:crypto');
const {digest} = require('./cloud.cjs');

// Offline only. The operator shares the fragment privately and configures
// the server with the digest and expiry. No model credentials are needed.
function makeInvite(minutes = 120) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7*24*60)
    throw Error('Choose a lifetime of 1 to 10080 minutes (7 days).');
  const token = randomBytes(32).toString('base64url');
  return {
    hash:digest(token),
    until:new Date(Date.now()+minutes*60000).toISOString(),
    fragment:'#review='+token
  };
}
if (require.main === module) {
  if (!process.stdout.isTTY) throw Error('Generate a private invitation in an interactive terminal.');
  const invitation = makeInvite(process.argv[2] === undefined ? 120 : Number(process.argv[2]));
  console.log('REVIEW_HASH='+invitation.hash+'\nREVIEW_UNTIL='+invitation.until);
  console.log('Private link suffix (keep out of logs and Git)\n'+invitation.fragment);
}
module.exports = {makeInvite};
