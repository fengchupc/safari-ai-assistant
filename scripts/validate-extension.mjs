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
if (!manifest.permissions.includes("nativeMessaging")) throw new Error("缺少 nativeMessaging 权限");
const expectedHosts = ["http://*/*", "https://*/*"];
if (JSON.stringify(manifest.host_permissions) !== JSON.stringify(expectedHosts)) {
  throw new Error("站点权限必须限制为普通 HTTP 和 HTTPS 页面");
}
const contentScript = manifest.content_scripts?.[0];
if (
  !contentScript ||
  JSON.stringify(contentScript.matches) !== JSON.stringify(expectedHosts) ||
  contentScript.js?.join(",") !== "content/extractor.js,content/content-script.js"
) {
  throw new Error("缺少 Safari 声明式内容脚本或加载顺序不正确");
}
if (manifest.content_security_policy.extension_pages.includes("unsafe-eval")) {
  throw new Error("CSP 不得允许 unsafe-eval");
}

console.log(`Manifest ${manifest.version} validated with ${requiredFiles.length} required files.`);
