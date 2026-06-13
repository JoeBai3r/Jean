#!/usr/bin/env node
import { runInit } from "./init";
import { ensureDashboard } from "../lib/dashboard";
import { latestSessionId } from "../lib/plans";

function printUsage(): void {
  console.log(`Usage: jean <command>

Commands:
  init     Set up Jean in the current directory
  review   Open the Jean dashboard to browse past plans and decisions

Run "jean init" inside a repository to get started.`);
}

function main(argv: string[]): void {
  const [command] = argv;

  switch (command) {
    case "init":
      runInit(process.cwd());
      break;
    case "review": {
      const sessionId = latestSessionId(process.cwd());
      if (!sessionId) {
        console.log("No Jean plans found yet in this repo.");
        break;
      }
      ensureDashboard(process.cwd(), sessionId);
      console.log("Opened the Jean dashboard in a new terminal window.");
      break;
    }
    case undefined:
    case "-h":
    case "--help":
    case "help":
      printUsage();
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      printUsage();
      process.exitCode = 1;
      break;
  }
}

main(process.argv.slice(2));
