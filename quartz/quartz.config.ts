import { QuartzConfig } from "./quartz/cfg"
import * as Plugin from "./quartz/plugins"

/**
 * Quartz 4 Configuration — Palacio Docs (LOGIX · Design System Esh — Modo Claro)
 *
 * See https://quartz.jzhao.xyz/configuration for more information.
 */
const config: QuartzConfig = {
  configuration: {
    pageTitle: "Palacio Docs",
    pageTitleSuffix: "",
    enableSPA: true,
    enablePopovers: true,
    analytics: null,
    locale: "pt-BR",
    baseUrl: "localhost",
    ignorePatterns: ["_templates", ".obsidian", ".trash"],
    defaultDateType: "modified",
    theme: {
      fontOrigin: "googleFonts",
      cdnCaching: true,
      typography: {
        header: "Cormorant Garamond",
        body: "Inter",
        code: "JetBrains Mono",
      },
      // Paleta LOGIX · Design System Esh (Modo Claro)
      colors: {
        lightMode: {
          light: "#faf8f3",
          lightgray: "rgba(22, 18, 10, 0.14)",
          gray: "#6b6457",
          darkgray: "#4a443a",
          dark: "#16120a",
          secondary: "#6e5d3a",
          tertiary: "#7a6438",
          highlight: "rgba(201, 174, 120, 0.18)",
          textHighlight: "rgba(201, 174, 120, 0.35)",
        },
        darkMode: {
          light: "#faf8f3",
          lightgray: "rgba(22, 18, 10, 0.14)",
          gray: "#6b6457",
          darkgray: "#4a443a",
          dark: "#16120a",
          secondary: "#6e5d3a",
          tertiary: "#7a6438",
          highlight: "rgba(201, 174, 120, 0.18)",
          textHighlight: "rgba(201, 174, 120, 0.35)",
        },
      },
    },
  },
  plugins: {
    transformers: [
      Plugin.FrontMatter(),
      Plugin.CreatedModifiedDate({
        priority: ["frontmatter", "filesystem"],
      }),
      Plugin.SyntaxHighlighting({
        theme: {
          light: "github-light",
          dark: "github-light",
        },
        keepBackground: false,
      }),
      Plugin.ObsidianFlavoredMarkdown({ enableInHtmlEmbed: false }),
      Plugin.GitHubFlavoredMarkdown(),
      Plugin.TableOfContents(),
      Plugin.CrawlLinks({ markdownLinkResolution: "shortest" }),
      Plugin.Description(),
    ],
    filters: [Plugin.RemoveDrafts()],
    emitters: [
      Plugin.AliasRedirects(),
      Plugin.ComponentResources(),
      Plugin.ContentPage(),
      Plugin.FolderPage(),
      Plugin.TagPage(),
      Plugin.ContentIndex({
        enableSiteMap: false,
        enableRSS: false,
      }),
      Plugin.Assets(),
      Plugin.Static(),
      Plugin.Favicon(),
      Plugin.NotFoundPage(),
    ],
  },
}

export default config
