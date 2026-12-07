import { builtinModules } from "node:module";
import type { AddressInfo } from "node:net";
import type { ConfigEnv, Plugin, UserConfig } from "vite";
import path from "path";

/*
 * Electron ja Node.js:n sisäiset moduulit jätetään bundlen ulkopuolelle.
 * Projektin npm-riippuvuudet niputetaan Viten buildiin, jotta ne ovat mukana
 * myös paketoidussa Electron-sovelluksessa.
 */
export const builtins = [
  "electron",
  ...builtinModules.map((moduleName) => [
    moduleName,
    `node:${moduleName}`,
  ]).flat(),
];

export const external = [...builtins];

export function getBuildConfig(
  env: ConfigEnv<"build">,
): UserConfig {
  const { root, mode, command } = env;

  return {
    root,
    mode,
    build: {
      // Prevent multiple builds from interfering with each other.
      emptyOutDir: false,
      // Multiple builds may conflict.
      outDir: ".vite/build",
      watch: command === "serve" ? {} : null,
      minify: command === "build",
    },
    clearScreen: false,
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
}

export function getDefineKeys(names: string[]) {
  const define: Record<string, VitePluginRuntimeKeys> = {};

  return names.reduce((acc, name) => {
    const upperCaseName = name.toUpperCase();

    const keys: VitePluginRuntimeKeys = {
      VITE_DEV_SERVER_URL:
        `${upperCaseName}_VITE_DEV_SERVER_URL`,
      VITE_NAME: `${upperCaseName}_VITE_NAME`,
    };

    return {
      ...acc,
      [name]: keys,
    };
  }, define);
}

export function getBuildDefine(env: ConfigEnv<"build">) {
  const { command, forgeConfig } = env;

  const names = forgeConfig.renderer
    .filter(({ name }) => name != null)
    .map(({ name }) => name!);

  const defineKeys = getDefineKeys(names);

  const define = Object.entries(defineKeys).reduce(
    (acc, [name, keys]) => {
      const { VITE_DEV_SERVER_URL, VITE_NAME } = keys;

      const definitions: Record<string, string | undefined> = {
        [VITE_DEV_SERVER_URL]:
          command === "serve"
            ? JSON.stringify(process.env[VITE_DEV_SERVER_URL])
            : undefined,
        [VITE_NAME]: JSON.stringify(name),
      };

      return {
        ...acc,
        ...definitions,
      };
    },
    {} as Record<string, string | undefined>,
  );

  return define;
}

export function pluginExposeRenderer(name: string): Plugin {
  const { VITE_DEV_SERVER_URL } = getDefineKeys([name])[name];

  return {
    name: "@electron-forge/plugin-vite:expose-renderer",

    configureServer(server) {
      process.viteDevServers ??= {};

      // Expose server for preload scripts hot reload.
      process.viteDevServers[name] = server;

      server.httpServer?.once("listening", () => {
        const addressInfo =
          server.httpServer?.address() as AddressInfo;

        // Expose env constant for main process use.
        process.env[VITE_DEV_SERVER_URL] =
          `http://localhost:${addressInfo.port}`;
      });
    },
  };
}

export function pluginHotRestart(
  command: "reload" | "restart",
): Plugin {
  return {
    name: "@electron-forge/plugin-vite:hot-restart",

    closeBundle() {
      if (command === "reload") {
        for (const server of Object.values(
          process.viteDevServers,
        )) {
          // Preload scripts hot reload.
          server.ws.send({ type: "full-reload" });
        }
      } else {
        // Main process hot restart.
        process.stdin.emit("data", "rs");
      }
    },
  };
}