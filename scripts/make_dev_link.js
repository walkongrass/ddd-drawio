import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const pluginName = JSON.parse(fs.readFileSync("plugin.json", "utf8")).name;
const targetDir = process.env.SIYUAN_PLUGIN_DIR ||
    path.join(os.homedir(), "SiYuan", "data", "plugins");
const devDir = path.resolve("dev");
const linkPath = path.join(targetDir, pluginName);

if (!fs.existsSync(targetDir)) throw new Error(`Plugin dir not found: ${targetDir}`);
if (!fs.existsSync(devDir)) fs.mkdirSync(devDir, { recursive: true });
if (fs.existsSync(linkPath)) {
    if (!fs.lstatSync(linkPath).isSymbolicLink()) {
        throw new Error(`Refusing to replace non-symlink: ${linkPath}`);
    }
    fs.unlinkSync(linkPath);
}
fs.symlinkSync(devDir, linkPath, "dir");
console.log(`Linked ${linkPath} -> ${devDir}`);
