import { useAssetPageBridge } from "../chat/use-asset-page";
import { listQuery, patchListQuery, readListParams } from "./page-contract";
import pageAssets from "../../generated/page-assets.json";
const asset = pageAssets["recruitment/talent"];
import type { TalentPage } from "./api";

export function useTalentPageBridge({ filters, data, error, apply }: {
  filters: ReturnType<typeof readListParams>;
  data?: TalentPage;
  error?: string;
  apply: (query: URLSearchParams) => void;
}) {
  useAssetPageBridge({
    asset, handler:"talent", params: filters, query: listQuery(filters), error, apply,
    patch: (values) => patchListQuery(filters, values),
    state: data ? { total: data.total, page: data.page, visibleCount: data.items.length } : undefined,
  });
}
