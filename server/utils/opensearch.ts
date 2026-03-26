import escape from "lodash/escape";
import env from "@server/env";

/**
 * Builds the OpenSearch description XML document.
 *
 * @param baseUrl the public base URL of the instance.
 * @returns the OpenSearch XML response body.
 */
export const opensearchResponse = (baseUrl: string): string => {
  // Escape interpolated values to prevent XML injection if APP_NAME or the
  // base URL contain special characters (<, >, &, ", ').
  const name = escape(env.APP_NAME);
  const url = escape(baseUrl);
  return `
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/" xmlns:moz="http://www.mozilla.org/2006/browser/search/">
  <ShortName>${name}</ShortName>
  <Description>Search ${name}</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <Image width="16" height="16" type="image/x-icon">${url}/images/favicon-16.png</Image>
  <Url type="text/html" method="get" template="${url}/search/{searchTerms}?ref=opensearch"/>
  <moz:SearchForm>${url}/search</moz:SearchForm>
</OpenSearchDescription>
`;
};
