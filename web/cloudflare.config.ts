import { defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: "0d52614a778f23f24587230e20766a20",
  worker: {
    name: "uk-plan2-student-loan-app",
    compatibilityDate: "2026-12-24",
    triggers: [
      triggers.fetch({
        pattern: "nick-chapman.co.uk/projects/student-loan*",
        zone: "nick-chapman.co.uk",
      }),
      triggers.fetch({
        pattern: "www.nick-chapman.co.uk/projects/student-loan*",
        zone: "nick-chapman.co.uk",
      }),
    ],
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true },
    },
  },
});
