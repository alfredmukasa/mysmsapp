/**
 * The whole app on this machine, accounts and storage included, without Docker.
 * Payments and email are stand-ins: nothing is charged and nothing is sent.
 * Video, transcripts and server conversion need the media container: MEDIA_CONTAINER=on npm run dev:full
 */
process.env.MEDIA_CONTAINER ||= 'off';
process.env.CONFIRM_EMAIL ||= 'off'; // sign up and go straight in
console.log('\n  My SMS App: http://localhost:5188\n');
await import('../e2e/stack.mjs');
