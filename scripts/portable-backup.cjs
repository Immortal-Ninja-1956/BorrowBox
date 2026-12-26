// Node 24. Only "create" needs the original Windows DPAPI account.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const magic = Buffer.from("BBOXDR01");
const headerSize = magic.length + 16 + 12;

function derive(header, phrase) {
  return crypto.scryptSync(phrase, header.subarray(8,24), 32, {
    N: 131072, r: 8, p: 1, maxmem: 256 * 1024 ** 2,
  });
}

function validate(dump, manifest) {
  const meta = JSON.parse(manifest.toString("utf8"));
  if (dump.subarray(0,5).toString() !== "PGDMP" || !meta.inv ||
      crypto.createHash("sha256").update(dump).digest("hex") !== meta.sha)
    throw Error("Invalid snapshot");
}

function seal(dump, manifest, phrase) {
  validate(dump, manifest);
  const header = Buffer.concat([magic, crypto.randomBytes(28)]);
  const key = derive(header, phrase);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(manifest.length);
  try {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, header.subarray(24));
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(length), cipher.update(manifest),
      cipher.update(dump), cipher.final(), cipher.getAuthTag()]);
  } finally { key.fill(0); }
}

function open(bytes, phrase) {
  const header = bytes.subarray(0, headerSize);
  if (bytes.length < headerSize + 20 || !header.subarray(0,8).equals(magic)) throw Error();
  const key = derive(header, phrase);
  try {
    const cipher = crypto.createDecipheriv("aes-256-gcm", key, header.subarray(24));
    cipher.setAAD(header);
    cipher.setAuthTag(bytes.subarray(-16));
    const body = Buffer.concat([cipher.update(bytes.subarray(headerSize,-16)), cipher.final()]);
    const offset = body.readUInt32BE() + 4;
    const manifest = body.subarray(4, offset), dump = body.subarray(offset);
    validate(dump, manifest);
    return { manifest, dump };
  } finally { key.fill(0); }
}

function source() {
  function read(file) {
    const result = spawnSync(path.join(process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $m=[IO.MemoryStream]::new(); [Console]::OpenStandardInput().CopyTo($m); $v=[Security.Cryptography.ProtectedData]::Unprotect($m.ToArray(),$null,'CurrentUser'); [Console]::OpenStandardOutput().Write($v,0,$v.Length)"],
      { input: fs.readFileSync(path.join("D:/BorrowBox-Phase7B", file)), windowsHide: true,
        timeout: 30000, maxBuffer: 128 * 1024 ** 2 });
    if (result.status !== 0) throw Error();
    return result.stdout;
  }
  return { dump: read("BorrowBox-application-v1.dpapi"), manifest: read("validation.dpapi") };
}

async function prompt(label, input = process.stdin, output = process.stderr, stdout = process.stdout) {
  if (!input.isTTY || !output.isTTY || !stdout.isTTY) throw Error();
  // Printable ASCII avoids keyboard normalization differences during recovery.
  const buffer = Buffer.alloc(256);
  let n = 0;
  input.setRawMode(true);
  try {
    output.write(label + " (hidden) ");
    return await new Promise((resolve, reject) => {
      const onData = chunk => {
        for (const b of chunk) {
          if (b === 13 || b === 10) {
            input.off("data", onData);
            return n >= 24 ? resolve(Buffer.from(buffer.subarray(0,n))) : reject(Error());
          }
          if (b === 8 || b === 127) { n = Math.max(n - 1, 0); continue; }
          if (b < 32 || b > 126 || n === buffer.length) {
            input.off("data", onData);
            return reject(Error());
          }
          buffer[n++] = b;
        }
      };
      input.on("data", onData);
      input.resume();
    });
  } finally {
    buffer.fill(0);
    input.setRawMode(false);
    input.pause();
    output.write("\n");
  }
}

async function main() {
  const [mode, file, dest, ...extra] = process.argv.slice(2);
  if (!["create","verify","extract"].includes(mode) || !file || extra.length ||
      (mode === "extract") !== Boolean(dest)) throw Error();
  const pass = await prompt("Enter 24-256 printable ASCII characters");
  try {
    if (mode === "create") {
      const confirm = await prompt("Repeat passphrase");
      try { if (!crypto.timingSafeEqual(pass,confirm)) throw Error(); }
      finally { confirm.fill(0); }
      const { dump, manifest } = source();
      const bytes = seal(dump, manifest, pass);
      fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600, flush: true });
    }
    const { dump, manifest } = open(fs.readFileSync(file), pass);
    if (mode === "extract") {
      fs.mkdirSync(dest, { mode: 0o700 });
      fs.writeFileSync(path.join(dest,"validation.json"), manifest, { mode: 0o600, flag: "wx" });
      fs.writeFileSync(path.join(dest,"application.dump"), dump, { mode: 0o600, flag: "wx" });
    }
    console.log("Archive authentication and dump checksum passed.");
  } finally { pass.fill(0); }
}

module.exports = { seal, open, prompt, source };
if (require.main === module) main().catch(() => {
  console.error("Stopped. Check private terminal, passphrase, paths and archive integrity.");
  process.exitCode = 1;
});
