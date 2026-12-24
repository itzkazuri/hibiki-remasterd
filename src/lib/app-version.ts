import packageJson from "../../package.json";

/**
 * User-facing app version. Tauri and Cargo require a three-part semver for
 * their manifest metadata, while Hibiki ships a four-part hotfix version.
 */
export const APP_VERSION: string = packageJson.version;
