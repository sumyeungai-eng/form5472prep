import { Children, isValidElement, type ReactNode } from "react";
import DataRetentionPage from "../../(marketing)/data-retention/page";
import SecurityPage from "../../(marketing)/security/page";
import { getPageMarkdown } from "@/lib/llms";
import { SITE_URL } from "@/lib/seo";

export const runtime = "nodejs";
export const revalidate = 3600;

// The policies keep their content in static JSX. Convert the elements inside
// LegalLayout directly so the Markdown carries the same text and tables.
function policyContent(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(policyContent).join("");
  if (typeof node === "string") return node;
  if (!isValidElement<{ children?: ReactNode; href?: string }>(node)) return "";

  const children = node.props.children;
  const content = policyContent(children);

  switch (node.type) {
    case "h2":
      return `## ${content}\n\n`;
    case "p":
    case "ul":
    case "table":
      return `${content.trimEnd()}\n\n`;
    case "li":
      return `- ${content}\n`;
    case "strong":
      return `**${content}**`;
    case "a":
      return `[${content}](${new URL(node.props.href!, SITE_URL)})`;
    case "tr": {
      const cells = Children.map(children, (cell) => policyContent(cell).replace(/\|/g, "\\|"));
      return `| ${cells?.join(" | ")} |\n`;
    }
    case "thead": {
      const row = Children.only(children);
      const columns = isValidElement<{ children?: ReactNode }>(row)
        ? Children.count(row.props.children)
        : 0;
      return `${content}| ${Array.from({ length: columns }, () => "---").join(" | ")} |\n`;
    }
    default:
      return content;
  }
}

function policyMarkdown(page: ReturnType<typeof DataRetentionPage>, path: string): string {
  const { title, lastUpdated, children } = page.props;
  return `# ${title}\nSource: ${SITE_URL}${path}\nLast updated: ${lastUpdated}\n\n${policyContent(children).trimEnd()}`;
}

export async function GET(_request: Request, { params }: { params: { path: string[] } }) {
  if (!params.path.every((segment) => /^[a-z0-9-]+$/.test(segment))) {
    return new Response(null, { status: 404 });
  }

  const path = `/${params.path.join("/")}`;
  const markdown =
    path === "/data-retention" ? policyMarkdown(DataRetentionPage(), path)
      : path === "/security" ? policyMarkdown(SecurityPage(), path)
      : await getPageMarkdown(path === "/index" ? "/" : path);

  if (markdown === null) return new Response(null, { status: 404 });
  return new Response(`${markdown}\n`, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Robots-Tag": "noindex",
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
}
