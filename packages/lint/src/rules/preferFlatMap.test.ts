import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferFlatMap } from "./preferFlatMap.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("filter then map into flatMap", preferFlatMap, {
  invalid: [
    {
      code: `const pins = crew.filter((member) => member.pinned).map((member) => member.tag);`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const pins = crew.flatMap((member) => (member.pinned ? [member.tag] : []));`
    },
    {
      code: `const tags = crew.filter((member) => member.rank ? member.badge : member.trial).map((member) => member.tag);`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const tags = crew.flatMap((member) => ((member.rank ? member.badge : member.trial) ? [member.tag] : []));`
    },
    {
      code: `const tags = crew.filter(({ rank, badge, trial }) => rank ? badge : trial).map(({ tag }) => tag);`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const tags = crew.flatMap(({ rank, badge, trial, tag }) => ((rank ? badge : trial) ? [tag] : []));`
    },
    {
      code: `const spans = tickets.filter((t) => t.open && t.id !== skipId).map((ticket) => ticket.span);`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const spans = tickets.flatMap((ticket) => (ticket.open && ticket.id !== skipId ? [ticket.span] : []));`
    },
    {
      code: `const cells = <ul>{rows.filter(Boolean).map((row) => { return <li key={row.id} />; })}</ul>;`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const cells = <ul>{rows.flatMap((row) => (row ? [<li key={row.id} />] : []))}</ul>;`
    },
    {
      code: `const refs = bookings.filter((booking) => booking.seats > 0).map((booking) => ({ ref: booking.id }));`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const refs = bookings.flatMap((booking) => (booking.seats > 0 ? [{ ref: booking.id }] : []));`
    },
    {
      code: `const labels = roster.filter(({ team }) => teams.includes(team)).map(({ label }) => label);`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const labels = roster.flatMap(({ team, label }) => (teams.includes(team) ? [label] : []));`
    },
    {
      code: `const sizes = parts.filter((part) => lookup(part.sku)?.fragile === flag).map(({ sku, weight }) => ({ sku, size: weight }));`,
      errors: [{ messageId: "useFlatMap" }],
      output: `const sizes = parts.flatMap(({ sku, weight }) => (lookup(sku)?.fragile === flag ? [{ sku, size: weight }] : []));`
    },
    {
      code: `const labels = roster.filter(({ team }) => team !== label).map(({ label }) => label);`,
      errors: [{ messageId: "useFlatMap" }],
      output: null
    },
    {
      code: `const ids = roster.filter((member) => isActive(member)).map(({ id }) => id);`,
      errors: [{ messageId: "useFlatMap" }],
      output: null
    },
    {
      code: `const lines = rows.filter((row) => row.shown).map((row, position) => \`\${position}. \${row.text}\`);`,
      errors: [{ messageId: "useFlatMap" }],
      output: null
    },
    {
      code: `const names = roster.filter((m) => m.id !== member.id).map((member) => member.name);`,
      errors: [{ messageId: "useFlatMap" }],
      output: null
    },
    {
      code: `const ids = roster.filter(isActive).map(toId);`,
      errors: [{ messageId: "useFlatMap" }],
      output: null
    }
  ],
  valid: [
    `const pins = crew.flatMap((member) => (member.pinned ? [member.tag] : []));`,
    `const pinned = crew.filter((member) => member.pinned);`,
    `const tags = crew.map((member) => member.tag);`
  ]
});
