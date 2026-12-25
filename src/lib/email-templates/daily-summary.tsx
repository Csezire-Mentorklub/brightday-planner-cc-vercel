import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";

import { translate, type Lang } from "@/i18n";

import type { TemplateEntry } from "./registry";

export interface SummaryItem {
  title: string;
  when: string;
  list: string;
}

export interface DailySummaryProps {
  lang?: Lang;
  /** The app's own address, without a trailing slash. */
  appUrl?: string;
  /** The page where this user turns the daily summary off. */
  unsubscribeUrl?: string;
  dateLabel?: string;
  counts?: { overdue: number; today: number; upcoming: number };
  overdue?: SummaryItem[];
  today?: SummaryItem[];
  upcoming?: SummaryItem[];
}

function Group({
  title,
  color,
  items,
  total,
  lang,
}: {
  title: string;
  color: string;
  items: SummaryItem[];
  total: number;
  lang: Lang;
}) {
  if (total === 0) return null;
  const more = total - items.length;
  return (
    <Section style={{ ...group, borderLeft: `6px solid ${color}` }}>
      <Text style={{ ...groupTitle, color }}>
        {title} ({total})
      </Text>
      {items.map((item, index) => (
        <Text key={index} style={row}>
          <strong>{item.title}</strong>
          <br />
          <span style={muted}>
            {item.when} · {item.list}
          </span>
        </Text>
      ))}
      {more > 0 && items.length > 0 ? (
        <Text style={{ ...row, ...muted }}>{translate(lang, "email.more", { count: more })}</Text>
      ) : null}
    </Section>
  );
}

const DailySummary = ({
  lang = "hu",
  appUrl,
  unsubscribeUrl,
  dateLabel = "",
  counts = { overdue: 0, today: 0, upcoming: 0 },
  overdue = [],
  today = [],
  upcoming = [],
}: DailySummaryProps) => {
  const summary = translate(lang, "email.summary", counts);
  const listsUrl = appUrl ? `${appUrl}/lists` : null;
  return (
    <Html lang={lang} dir="ltr">
      <Head />
      <Preview>{summary}</Preview>
      <Body style={main}>
        <Container style={container}>
          <Text style={brand}>{translate(lang, "app.name")}</Text>
          <Heading style={heading}>{translate(lang, "email.heading", { date: dateLabel })}</Heading>
          <Text style={lead}>{summary}</Text>

          <Group
            title={translate(lang, "email.overdue")}
            color="#c62828"
            items={overdue}
            total={counts.overdue}
            lang={lang}
          />
          <Group
            title={translate(lang, "email.today")}
            color="#6d3fd4"
            items={today}
            total={counts.today}
            lang={lang}
          />
          <Group
            title={translate(lang, "email.upcoming")}
            color="#0f8a7a"
            items={upcoming}
            total={counts.upcoming}
            lang={lang}
          />

          {listsUrl ? (
            <Section style={{ textAlign: "center", margin: "28px 0 8px" }}>
              <Button href={listsUrl} style={button}>
                {translate(lang, "email.open")}
              </Button>
            </Section>
          ) : null}
          <Text style={footer}>{translate(lang, "email.why")}</Text>
          {unsubscribeUrl ? (
            <Text style={footer}>
              <Link href={unsubscribeUrl} style={footerLink}>
                {translate(lang, "email.unsubscribe")}
              </Link>
            </Text>
          ) : null}
        </Container>
      </Body>
    </Html>
  );
};

export const template = {
  component: DailySummary,
  subject: (data: Record<string, any>) => {
    const props = data as DailySummaryProps;
    return translate(props.lang ?? "hu", "email.subject", {
      overdue: props.counts?.overdue ?? 0,
      today: props.counts?.today ?? 0,
    });
  },
  displayName: "Daily summary",
  previewData: {
    lang: "en",
    dateLabel: "Wednesday 10 March 2027",
    counts: { overdue: 1, today: 2, upcoming: 1 },
    overdue: [{ title: "Return library books", when: "Tue 9 Mar", list: "Home" }],
    today: [
      { title: "Maths homework", when: "Wed 10 Mar, 18:00", list: "School" },
      { title: "Water the plants", when: "Wed 10 Mar", list: "Home" },
    ],
    upcoming: [{ title: "History exam", when: "Mon 15 Mar", list: "School" }],
  } satisfies DailySummaryProps,
} satisfies TemplateEntry;

const font = "Nunito, 'Segoe UI', Arial, sans-serif";
const main = { backgroundColor: "#ffffff", fontFamily: font, color: "#1f1b2e" };
const container = { padding: "24px 20px", maxWidth: "560px" };
const brand = { fontSize: "14px", fontWeight: 800, color: "#6d3fd4", margin: "0 0 4px" };
const heading = { fontSize: "24px", fontWeight: 800, lineHeight: "1.25", margin: "0 0 8px" };
const lead = { fontSize: "16px", color: "#5b5670", margin: "0 0 20px" };
const group = {
  backgroundColor: "#f7f5fb",
  borderRadius: "14px",
  padding: "12px 16px",
  margin: "0 0 14px",
};
const groupTitle = { fontSize: "16px", fontWeight: 800, margin: "0 0 6px" };
const row = { fontSize: "16px", lineHeight: "1.4", margin: "0 0 10px" };
const muted = { fontSize: "14px", color: "#5b5670" };
const button = {
  backgroundColor: "#6d3fd4",
  color: "#ffffff",
  fontSize: "16px",
  fontWeight: 700,
  borderRadius: "999px",
  padding: "14px 28px",
  textDecoration: "none",
};
const footer = { fontSize: "13px", color: "#7a7590", margin: "20px 0 0" };
const footerLink = { color: "#7a7590", textDecoration: "underline" };
