import { access, readFile } from "node:fs/promises";
import path from "node:path";

const extensionRoot = path.resolve("extension");
const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));
const requiredFiles = [
  manifest.background.service_worker,
  "content/extractor.js",
  "content/content-script.js",
  "panel/index.html",
  "panel/panel.css",
  "panel/panel.js"
];

await Promise.all(requiredFiles.map((file) => access(path.join(extensionRoot, file))));

if (manifest.manifest_version !== 3) throw new Error("manifest_version 必须为 3");
if (!manifest.permissions.includes("activeTab")) throw new Error("缺少 activeTab 权限");
if (manifest.host_permissions?.length) throw new Error("开发版本不应常驻申请全站访问权限");
if (manifest.content_security_policy.extension_pages.includes("unsafe-eval")) {
  throw new Error("CSP 不得允许 unsafe-eval");
}

console.log(`Manifest ${manifest.version} validated with ${requiredFiles.length} required files.`);
