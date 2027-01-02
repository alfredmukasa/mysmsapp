# The malware scanner

Checks shared files before anybody is invited. A container of its own: ClamAV, and a small server in front of it that only
the Worker can talk to (`worker/src/sharing/scanner.ts`). It never calls anybody. Its only way out is a gate in the Worker
that lets it fetch ClamAV's signatures.

1. `app.js` takes one file at a time, writes it to its own disk, and works out the SHA-256 of what it wrote.
2. `inspect.js` looks at what kind of file it is. Programs, scripts, web pages, macros, locked files, ZIPs inside ZIPs and
   ZIPs that grow too large are declined. `policy.json` lists what is allowed; the Worker reads the same list.
3. `clamd.js` lets ClamAV read the file. Anything but a clear answer counts as "not checked", never as "clean".

ClamAV does not check files of 2 GB or more, and may still answer "OK" for them. So the size is limited here, in the Worker
and in `clamd.conf`, always below that.

## Testing

`npm ci && npm test` here needs no ClamAV: it uses a pretend one. `test/real.js` uses the real one with the harmless EICAR
test file and a file of the largest size. GitHub does that for every pull request (the *scanner* job in `ci.yml`).

On your own computer, `npm run dev` leaves shared files unchecked, and so unshared, unless you choose one of these:

- `LOCAL_CLAMD=/path/to/clamd.sock npm run dev` uses a ClamAV that is running already.
- `PRETEND_SCANNER=1 npm run dev` uses a pretend one, which finds only files with `PRETEND MALWARE FOR TESTS` in them.
