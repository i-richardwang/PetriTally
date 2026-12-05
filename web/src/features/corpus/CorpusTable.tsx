import { Link } from "@tanstack/react-router";
import { Search, SearchX } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { SampleOverview } from "../../domain/corpus/read-model";
import type { ModelTag } from "../../domain/corpus/schema";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { usePagedSearch } from "../../ui/hooks/usePagedSearch";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { Icon } from "../../ui/kit/Icon";
import { Input } from "../../ui/kit/Input";
import { Pagination } from "../../ui/kit/Pagination";
import { PreviewThumb } from "../../ui/kit/PreviewLayout";
import { Select } from "../../ui/kit/Select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { Tag } from "../../ui/kit/Tag";
import { TextLink } from "../../ui/kit/TextLink";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import { modelName } from "../../ui/model-names";
import { previewSrc } from "../../ui/viewport/picture";
import {
  BoxCount,
  hasQualityNotes,
  ImageQuality,
  ImageStatus,
} from "./image-facts";
import { RemoveImageButton } from "./RemoveImageButton";
import { SampleTags, SplitControl } from "./SampleControls";

type Filter = "reviewed" | "unreviewed" | "pendingAi" | "all";

export function CorpusTable({
  model,
  tags,
  tag,
  hasCurrentVersion,
  setTag,
  empty,
  images,
}: {
  model: Model;
  tags: ModelTag[];
  tag?: string;
  hasCurrentVersion: boolean;
  setTag: (tag: string | undefined) => void;
  empty: ReactNode;
  images: SampleOverview[];
}) {
  useRouteRefresh(
    10_000,
    (hasCurrentVersion && images.some((i) => i.state === "unread")) ||
      images.some((i) => i.hasPendingAi),
  );
  const [split, setSplit] = useState("all");
  const { query, setQuery, filter, setFilter, matches, shown, pagination } =
    usePagedSearch<SampleOverview, Filter>(
      images.filter(
        (i) =>
          (!tag || i.tags.includes(tag)) &&
          (split === "all" || (i.split ?? "none") === split),
      ),
      {
        text: (image) => image.filename,
        initialFilter: "all",
        accepts: (image, filter) =>
          filter === "all" ||
          (filter === "pendingAi"
            ? image.hasPendingAi
            : filter === "unreviewed"
              ? image.state !== "reviewed"
              : image.state === "reviewed"),
      },
    );
  return (
    <Table
      aria-label={m.corpus_images_table({ model: modelName(model) })}
      size="small"
      narrow="cards"
      toolbar={
        images.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={m.corpus_search()}
              className="w-48"
              placeholder={m.corpus_search()}
              prefix={<Icon icon={Search} size={14} />}
              size="small"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
            <ToggleGroup
              aria-label={m.corpus_state_filter()}
              variant="outlined"
              value={filter}
              options={[
                { value: "all", label: m.corpus_state_all() },
                { value: "pendingAi", label: m.ai_pending_images_tab() },
                { value: "reviewed", label: m.reviewed_label() },
                { value: "unreviewed", label: m.to_review_label() },
              ]}
              onChange={setFilter}
            />
            <Select
              aria-label={m.image_split()}
              value={split}
              onChange={setSplit}
              options={[
                { value: "all", label: m.corpus_all_splits() },
                { value: "train", label: m.image_split_train() },
                { value: "val", label: m.image_split_val() },
                { value: "none", label: m.corpus_unassigned() },
              ]}
            />
            <Select
              aria-label={m.corpus_tags()}
              value={tag ?? ""}
              onChange={(id) => setTag(id || undefined)}
              options={[
                { value: "", label: m.corpus_all_tags() },
                ...tags.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          </div>
        ) : undefined
      }
      footer={pagination ? <Pagination {...pagination} /> : undefined}
      empty={
        images.length === 0 ? (
          empty
        ) : matches.length === 0 ? (
          <Empty
            icon={SearchX}
            title={m.corpus_no_matches()}
            description={m.corpus_no_matches_description()}
          />
        ) : undefined
      }
    >
      <TableHeader>
        <tr>
          <TableHead>{m.image_label()}</TableHead>
          <TableHead className="w-44">{m.status_label()}</TableHead>
          <TableHead>{m.image_split()}</TableHead>
          <TableHead>{m.corpus_tags()}</TableHead>
          <TableHead className="w-1/4">{m.corpus_column_quality()}</TableHead>
          <TableHead className="w-20" numeric>
            {m.boxes_label()}
          </TableHead>
          <TableHead className="w-12">
            <span className="sr-only">{m.column_actions()}</span>
          </TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {shown.map((image) => {
          return (
            <TableRow key={image.digest} clickable>
              <TableCell cellSlot="title">
                <Flexbox horizontal align="center" gap={10}>
                  <PreviewThumb src={previewSrc(image.digest)} alt="" />
                  <TextLink
                    className="block max-w-80 truncate"
                    render={
                      <Link
                        to="/models/$model/images/$digest"
                        params={{ model: model.id, digest: image.digest }}
                        search={{ tag }}
                      />
                    }
                  >
                    {image.filename}
                  </TextLink>
                </Flexbox>
              </TableCell>
              <TableCell cellLabel={m.status_label()}>
                <ImageStatus image={image} />
              </TableCell>
              <TableCell cellLabel={m.image_split()}>
                <SplitControl model={model.id} sample={image} />
              </TableCell>
              <TableCell cellLabel={m.corpus_tags()}>
                <SampleTags model={model.id} sample={image} tags={tags} />
              </TableCell>
              <TableCell cellLabel={m.corpus_column_quality()}>
                <Flexbox horizontal align="center" gap={6} wrap="wrap">
                  {image.dish ? (
                    <Tag size="small">{m.corpus_dish()}</Tag>
                  ) : null}
                  {(!image.dish || hasQualityNotes(image)) && (
                    <ImageQuality image={image} />
                  )}
                </Flexbox>
              </TableCell>
              <TableCell cellLabel={m.boxes_label()} numeric>
                <BoxCount image={image} />
              </TableCell>
              <TableCell cellSlot="actions" className="text-end">
                <RemoveImageButton model={model} image={image} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
