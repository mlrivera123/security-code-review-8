import dns from "node:dns";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { randomString } from "@shared/random";
import env from "@server/env";
import { InvalidRequestError } from "@server/errors";

const UrlIdLength = 10;

/** IP ranges that are not allowed for outbound requests. */
const privateRanges = new Set([
  "private",
  "loopback",
  "linkLocal",
  "uniqueLocal",
  "unspecified",
]);

export const generateUrlId = () => randomString(UrlIdLength);

/**
 * Checks if an IP address is private, loopback, or link-local.
 *
 * @param ip - The IP address to check.
 * @returns true if the IP is private.
 */
export function isPrivateIP(ip: string): boolean {
  if (!ipaddr.isValid(ip)) {
    return false;
  }
  return privateRanges.has(ipaddr.parse(ip).range());
}

/**
 * Checks whether an IP address is present in the allowed private IP list,
 * supporting both exact matches and CIDR ranges.
 *
 * @param ip - the IP address to check.
 * @returns true if the IP is explicitly allowed.
 */
function isAllowedPrivateIP(ip: string): boolean {
  const allowList = env.ALLOWED_PRIVATE_IP_ADDRESSES;
  if (!allowList || allowList.length === 0) {
    return false;
  }

  if (!ipaddr.isValid(ip)) {
    return false;
  }

  const addr = ipaddr.parse(ip);

  for (const entry of allowList) {
    if (net.isIP(entry)) {
      if (entry === ip) {
        return true;
      }
    } else if (ipaddr.isValid(entry.split("/")[0])) {
      try {
        if (addr.match(ipaddr.parseCIDR(entry))) {
          return true;
        }
      } catch {
        // Skip invalid CIDR entries
      }
    }
  }

  return false;
}

/**
 * Validates that a URL does not resolve to a private or internal IP address.
 * Respects the ALLOWED_PRIVATE_IP_ADDRESSES environment variable.
 *
 * WARNING: This is a preflight check only and is vulnerable to DNS-rebinding
 * TOCTOU attacks – an attacker-controlled DNS server can return a public IP
 * here and a private IP when the caller subsequently connects. For actual
 * SSRF protection use `@server/utils/fetch` which enforces the check at
 * connection time via request-filtering-agent. This function is suitable
 * only for early user-facing validation (e.g. rejecting obviously-bad URLs
 * in a form before they are persisted).
 *
 * @param url - the URL to validate.
 * @throws InvalidRequestError if the URL resolves to a private IP that is not allowed.
 */
export async function validateUrlNotPrivate(url: string) {
  const { hostname } = new URL(url);

  if (net.isIP(hostname)) {
    if (isPrivateIP(hostname) && !isAllowedPrivateIP(hostname)) {
      throw InvalidRequestError(
        `DNS lookup ${hostname} is not allowed.` +
          (env.isCloudHosted
            ? ""
            : " To allow this request, add the IP address or CIDR range to the ALLOWED_PRIVATE_IP_ADDRESSES environment variable.")
      );
    }
    return;
  }

  // Resolve ALL addresses (A and AAAA), not just the first. An attacker can
  // configure DNS to return [public, private] and rely on round-robin or
  // fallback to reach the private one on the subsequent connect.
  const results = await dns.promises.lookup(hostname, {
    all: true,
    verbatim: true,
  });

  for (const { address } of results) {
    if (isPrivateIP(address) && !isAllowedPrivateIP(address)) {
      throw InvalidRequestError(
        `DNS lookup ${address} (${hostname}) is not allowed.` +
          (env.isCloudHosted
            ? ""
            : " To allow this request, add the IP address or CIDR range to the ALLOWED_PRIVATE_IP_ADDRESSES environment variable.")
      );
    }
  }
}
