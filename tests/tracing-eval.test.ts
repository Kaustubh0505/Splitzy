import { it, expect } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
it("the trusted synthetic runner saves matching private trace links and leaves scoring local", async () => {
  const dir = await mkdtemp(join(tmpdir(), "splitzy-tracing-eval-"));
  const preload = join(dir, "mock.mjs"),
    report = join(dir, "report.json"),
    requests = join(dir, "requests.json");
  try {
    await writeFile(
      preload,
      `
 import fs from 'node:fs';
 const rows=[];
 globalThis.fetch=async(url,init={})=>{
   const u=new URL(url);let body=init.body?JSON.parse(await new Response(init.body).text()):null;
   rows.push({path:u.pathname,method:init.method??'GET',body});fs.writeFileSync(process.env.TRACE_REQUESTS,JSON.stringify(rows));
   if(u.hostname==='api.groq.com')return Response.json({usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15},choices:[{message:{content:JSON.stringify({decision:{action:'draft_expense',followUp:false,draft:{amount:'501.01',description:null,payer:null,participants:null,exclude:null,date:null,period:null,category:null,splitType:'EQUAL',parts:null}}})}}]});
   if(u.pathname==='/runs'&&init.method==='POST')return Response.json({});
   if(u.pathname.startsWith('/runs/')&&!init.method){const id=u.pathname.split('/').at(-1);return Response.json({id,name:'synthetic',run_type:'chain',start_time:new Date().toISOString(),app_path:'/o/synthetic/projects/p/synthetic/r/'+id});}
   if(u.pathname.startsWith('/runs/')&&init.method==='GET'){const id=u.pathname.split('/').at(-1);return Response.json({id,name:'synthetic',run_type:'chain',start_time:new Date().toISOString(),app_path:'/o/synthetic/projects/p/synthetic/r/'+id});}
   throw Error('Unexpected network endpoint');
 };
 `,
    );
    await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", "--import", preload, "scripts/evals/intent-run.ts"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          GROQ_API_KEY: "synthetic-test-key",
          GROQ_MODEL: "openai/gpt-oss-20b",
          LANGSMITH_TRACING: "true",
          LANGSMITH_API_KEY: "synthetic-trace-key",
          LANGSMITH_PROJECT: "splitzy-dev",
          LANGSMITH_EVAL_PROJECT: "splitzy-evals",
          LANGSMITH_ENDPOINT: "https://api.smith.langchain.com",
          EVAL_LIMIT: "1",
          EVAL_RUNS: "1",
          EVAL_SPLIT: "development",
          EVAL_KIND: "expense",
          EVAL_DELAY_MS: "0",
          EVAL_BASELINE: "",
          EVAL_VALIDATE_ONLY: "",
          EVAL_REPORT: report,
          TRACE_REQUESTS: requests,
        },
        timeout: 15000,
      },
    );
    const result = JSON.parse(await readFile(report, "utf8"));
    expect(result.passed).toBe(1);
    expect(result.releaseGate).toBe(false);
    const row = result.rows[0];
    expect(row.traceId).toBeTruthy();
    expect(row.traceDeliveryStatus).toBe("delivered");
    expect(row.traceUrl).toContain(row.traceId);
    expect(row.traces[0].traceId).toBe(row.traceId);
    const network = JSON.parse(await readFile(requests, "utf8"));
    expect(
      network.every(
        (r: any) =>
          r.path.startsWith("/runs") ||
          r.path === "/openai/v1/chat/completions",
      ),
    ).toBe(true);
    const payloads = network
      .filter((r: any) => r.path === "/runs")
      .map((r: any) => r.body);
    expect(payloads.every((p: any) => p.session_name === "splitzy-evals")).toBe(
      true,
    );
    expect(JSON.stringify(payloads)).toContain("split 501.01 equally");
    expect(JSON.stringify(payloads)).not.toContain("expectedTotal");
    expect(
      payloads.filter((p: any) => p.name === "evaluation.turn"),
    ).toHaveLength(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
