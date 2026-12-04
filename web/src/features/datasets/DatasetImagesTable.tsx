import { Link } from "@tanstack/react-router";
import { Search, SearchX } from "lucide-react";
import type { ReactNode } from "react";

import type {
  DatasetImageOverview,
  DatasetImageState,
} from "../../domain/datasets/read-model";
import type { NamedDataset } from "../../domain/datasets/schema";
import { m } from "../../paraglide/messages";
import { usePagedSearch } from "../../ui/hooks/usePagedSearch";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { Empty } from "../../ui/kit/Empty";
import { Icon } from "../../ui/kit/Icon";
import { Input } from "../../ui/kit/Input";
import { Pagination } from "../../ui/kit/Pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { TextLink } from "../../ui/kit/TextLink";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import { BoxCount, ImageQuality, ImageStatus } from "./image-facts";
import { DATASET_IMAGE_STATES } from "./image-state";
import { datasetImageStateLabel } from "./labels";
import { RemoveImageButton } from "./RemoveImageButton";

type Filter = DatasetImageState | "pendingAi" | "all";

export function DatasetImagesTable({
  dataset,
  empty,
  images,
  image: selectedImage,
}: {
  dataset: NamedDataset;
  empty: ReactNode;
  images: DatasetImageOverview[];
  image?: string;
}) {
  useRouteRefresh(10_000);
  const hasPendingAi = images.some((image) => image.hasPendingAi);
  const { query, setQuery, filter, setFilter, matches, shown, pagination } =
    usePagedSearch<DatasetImageOverview, Filter>(images, {
      text: (image) => image.filename,
      initialFilter: "all",
      accepts: (image, filter) =>
        filter === "all" ||
        (filter === "pendingAi" ? image.hasPendingAi : image.state === filter),
    });
  return (
    <Table
      aria-label={m.dataset_images_table({ dataset: dataset.name })}
      size="small"
      narrow="cards"
      toolbar={
        images.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={m.dataset_search()}
              className="w-48"
              placeholder={m.dataset_search()}
              prefix={<Icon icon={Search} size={14} />}
              size="small"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
            <ToggleGroup
              aria-label={m.dataset_state_filter()}
              variant="outlined"
              value={filter}
              options={[
                { value: "all", label: m.dataset_state_all() },
                ...(hasPendingAi
                  ? [
                      {
                        value: "pendingAi" as const,
                        label: m.ai_suggestions_label(),
                      },
                    ]
                  : []),
                ...DATASET_IMAGE_STATES.map((state) => ({
                  value: state,
                  label: datasetImageStateLabel(state),
                })),
              ]}
              onChange={setFilter}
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
            title={m.dataset_no_matches()}
            description={m.dataset_no_matches_description()}
          />
        ) : undefined
      }
    >
      <TableHeader>
        <tr>
          <TableHead>{m.image_label()}</TableHead>
          <TableHead className="w-44">{m.status_label()}</TableHead>
          <TableHead className="w-1/4">{m.dataset_column_quality()}</TableHead>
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
            <TableRow
              key={image.digest}
              clickable
              data-state={
                image.digest === selectedImage ? "selected" : undefined
              }
            >
              <TableCell cellSlot="title">
                <TextLink
                  className="block max-w-80 truncate"
                  render={
                    <Link
                      to="/datasets/$dataset"
                      params={{ dataset: dataset.id }}
                      search={{ image: image.digest }}
                    />
                  }
                >
                  {image.filename}
                </TextLink>
              </TableCell>
              <TableCell cellLabel={m.status_label()}>
                <ImageStatus image={image} />
              </TableCell>
              <TableCell cellLabel={m.dataset_column_quality()}>
                <ImageQuality image={image} />
              </TableCell>
              <TableCell cellLabel={m.boxes_label()} numeric>
                <BoxCount image={image} />
              </TableCell>
              <TableCell cellSlot="actions" className="text-end">
                <RemoveImageButton dataset={dataset} image={image} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
