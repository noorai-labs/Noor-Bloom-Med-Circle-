import React, { useContext, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import {
  fileTypes,
  fileLabels,
  RecordFileArt,
} from "../components/record-file-art";
import { HealthFolderArt } from "../components/health-folder-art";
import { RecordThumbnail } from "../components/record-attachment";
import {
  Body,
  Button,
  Card,
  Chip,
  Chips,
  Empty,
  FocusedFieldContext,
  Icon,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
import {
  formatDate,
  providers,
  type ClinicState,
  type RecordItem,
} from "../clinic";

export const RECORD_TYPES = [
  "Lab report",
  "Prescription",
  "Doctor note",
  "Discharge summary",
  "Other",
];
const quickFilters = ["All", "Lab report", "Prescription"];
const moreFilters = [...RECORD_TYPES.slice(2), "History", "Care plans"];

function RecordRow({
  record,
  readOnly,
  divider,
  grid,
  previewImages,
}: {
  record: RecordItem;
  readOnly: boolean;
  divider: boolean;
  grid: boolean;
  previewImages: boolean;
}) {
  const attached = !!(record.fileId || record.uri);
  const format = attached ? fileLabels[record.mime ?? ""] : undefined;
  const date = formatDate(record.date);
  const label = [
    record.name,
    record.category,
    date,
    attached ? "Attachment saved" : "Sample record",
    readOnly && "Read-only",
  ];
  const suffix = record.name.match(/\.(png|jpg|jpeg|webp|pdf)$/i)?.[1];
  const name =
    suffix && suffix.toUpperCase().replace("JPEG", "JPG") === format
      ? record.name.slice(0, -(suffix.length + 1)) || record.name
      : record.name;
  const type = fileTypes[record.category] ?? fileTypes.Other;
  const fileArt = (
    <RecordFileArt category={record.category} format={format} large={grid} />
  );
  const showImage = previewImages && attached && record.mime?.startsWith("image/");
  const thumbnail = showImage ? (
    <RecordThumbnail record={record}>{fileArt}</RecordThumbnail>
  ) : (
    fileArt
  );
  const flags = [readOnly && "Read-only", !attached && "Sample record"]
    .filter(Boolean)
    .join(" · ");
  const contents = (
    <View style={grid ? ui.gridBody : ui.rowBody}>
      <Text style={[ui.filename, grid && ui.gridName]} numberOfLines={2}>
        {name}
      </Text>
      <Text style={ui.meta}>
        {grid ? date : `${record.category} · ${date}`}
      </Text>
      {!!flags && <Text style={ui.status}>{flags}</Text>}
    </View>
  );
  return (
    <Touch
      label={label.filter(Boolean).join(", ")}
      containerStyle={grid ? ui.cell : undefined}
      style={grid ? ui.gridCard : ui.file}
      onPress={() =>
        router.push({ pathname: "/record/[id]", params: { id: record.id } })
      }
    >
      {grid ? (
        <>
          <View style={[ui.cover, { backgroundColor: type.tint }]}>
            <View style={ui.coverHeading}>
              <Icon name={type.icon} size={15} color={type.color} />
              <Text style={[ui.category, { color: type.color }]}>
                {record.category}
              </Text>
            </View>
            <View style={ui.coverArt} pointerEvents="none">
              {thumbnail}
            </View>
          </View>
          {contents}
        </>
      ) : (
        <>
          <View style={showImage ? ui.preview : ui.tile} pointerEvents="none">
            {thumbnail}
          </View>
          <View style={[ui.fileContent, divider && ui.divider]}>
            {contents}
            <Icon name="chevron-forward" size={17} color="#73888C" />
          </View>
        </>
      )}
    </Touch>
  );
}

export function RecordGroup({
  records,
  readOnly = false,
  grid = false,
  previewImages = grid,
}: {
  records: RecordItem[];
  readOnly?: boolean;
  grid?: boolean;
  previewImages?: boolean;
}) {
  const [page, setPage] = useState(0);
  if (!records.length) return null;
  // Bound the number of private attachments held in memory.
  const pageSize = 6;
  const pages = Math.ceil(records.length / pageSize);
  const current = Math.min(page, pages - 1);
  const visible = previewImages
    ? records.slice(current * pageSize, (current + 1) * pageSize)
    : records;
  const items = visible.map((record, index) => (
    <RecordRow
      key={record.id}
      record={record}
      readOnly={readOnly}
      grid={grid}
      previewImages={previewImages}
      divider={index > 0}
    />
  ));
  return (
    <>
      {grid ? (
        <View style={ui.grid}>{items}</View>
      ) : (
        <Card style={[ui.card, ui.group]}>{items}</Card>
      )}
      {previewImages && pages > 1 && (
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Touch
            label="Previous documents"
            disabled={!current}
            onPress={() => setPage(current - 1)}
            style={styles.iconButton}
          >
            <Icon name="chevron-back" color={theme.green} />
          </Touch>
          <Body muted>
            {current + 1} / {pages}
          </Body>
          <Touch
            label="Next documents"
            disabled={current + 1 === pages}
            onPress={() => setPage(current + 1)}
            style={styles.iconButton}
          >
            <Icon name="chevron-forward" color={theme.green} />
          </Touch>
        </View>
      )}
    </>
  );
}

function HealthSummary({
  rows,
  expanded,
  canEdit,
  toggle,
}: {
  rows: string[][];
  expanded: boolean;
  canEdit: boolean;
  toggle: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 365 || fontScale > 1.15;
  const details = rows.filter(([, value]) => value?.trim());
  return (
    <View style={ui.summary}>
      <Touch
        label={expanded ? "Collapse health summary" : "Expand health summary"}
        onPress={toggle}
      >
        <LinearGradient
          colors={["#0C7866", "#08584F"]}
          start={{ x: 0, y: 0.2 }}
          end={{ x: 1, y: 0.75 }}
          style={[ui.banner, compact && { gap: 9, paddingHorizontal: 12 }]}
        >
          {fontScale <= 1.45 && (
            <View pointerEvents="none" style={ui.art}>
              <HealthFolderArt width={compact ? 65 : 86} />
            </View>
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={ui.bannerTitle}>Health summary</Text>
            <Text style={ui.caption}>
              {expanded
                ? "Hide details"
                : compact
                  ? "View details"
                  : "Conditions and medicines"}
            </Text>
          </View>
          <View style={ui.disclosure}>
            <Icon
              name={expanded ? "chevron-up" : "chevron-down"}
              size={18}
              color="white"
            />
          </View>
        </LinearGradient>
      </Touch>
      {expanded && (
        <View style={ui.summaryDetails}>
          {details.length ? (
            details.map(([key, value]) => (
              <View key={key} style={{ gap: 3 }}>
                <Text style={ui.detailLabel}>{key}</Text>
                <Body>{value.trim()}</Body>
              </View>
            ))
          ) : (
            <Body muted>No health details have been added yet.</Body>
          )}
          {canEdit && (
            <Touch
              label="Edit health profile"
              onPress={() => router.push("/edit-profile")}
              style={[
                styles.row,
                { minHeight: 44, gap: 7, alignSelf: "flex-start" },
              ]}
            >
              <Icon name="create-outline" size={17} />
              <Text style={ui.status}>Edit health profile</Text>
            </Touch>
          )}
        </View>
      )}
    </View>
  );
}

function RecordSearch({
  query,
  setQuery,
  filter,
  setFilter,
}: {
  query: string;
  setQuery: (query: string) => void;
  filter: string;
  setFilter: (filter: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const other = !quickFilters.includes(filter);
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 365 || fontScale > 1.1;
  const [focused, setFocused] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const reveal = useContext(FocusedFieldContext);
  return (
    <View style={{ gap: 12 }}>
      <View style={[ui.search, focused && ui.focus]}>
        <View style={ui.searchField}>
          <Icon name="search-outline" color={theme.muted} size={19} />
          <TextInput
            ref={input}
            accessibilityLabel="Search records"
            placeholder="Search records"
            placeholderTextColor={theme.muted}
            value={query}
            onChangeText={setQuery}
            style={ui.input}
            returnKeyType="search"
            autoCorrect={false}
            onFocus={() => {
              setFocused(true);
              reveal(input.current);
            }}
            onBlur={() => {
              setFocused(false);
              reveal(null);
            }}
          />
          {!!query && (
            <Touch
              label="Clear search"
              style={ui.control}
              onPress={() => setQuery("")}
            >
              <Icon name="close-circle" color={theme.muted} size={18} />
            </Touch>
          )}
        </View>
      </View>
      <View style={ui.quickFilters}>
        {quickFilters.map((item) => (
          <Touch
            key={item}
            label={item}
            containerStyle={ui.quickChoice}
            selected={filter === item}
            onPress={() => {
              setFilter(item);
              setOpen(false);
            }}
            style={[
              ui.pill,
              !compact && ui.widePill,
              filter === item && ui.selected,
            ]}
          >
            <Text style={[ui.pillText, filter === item && ui.selectedText]}>
              {item === "Lab report"
                ? compact
                  ? "Labs"
                  : "Lab reports"
                : item === "Prescription"
                  ? "Prescriptions"
                  : "All"}
            </Text>
          </Touch>
        ))}
        <Touch
          label={open ? "Close record filters" : "Filter records"}
          selected={open || other}
          onPress={() => {
            input.current?.blur();
            setOpen(!open);
          }}
          style={[ui.pill, ui.filter, (open || other) && ui.selected]}
        >
          <Icon
            name="options-outline"
            size={20}
            color={open || other ? "white" : theme.ink}
          />
        </Touch>
      </View>
      {open ? (
        <Chips
          values={moreFilters}
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setOpen(false);
          }}
        />
      ) : (
        other && (
          <Touch
            label={`Clear ${filter} filter`}
            style={ui.applied}
            onPress={() => setFilter("All")}
          >
            <Text style={ui.appliedLabel}>{filter}</Text>
            <Icon name="close" size={16} color="white" />
          </Touch>
        )
      )}
    </View>
  );
}

export function RecordList({
  state,
}: {
  state: Pick<ClinicState, "records" | "consultations" | "profile" | "session">;
}) {
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [newest, setNewest] = useState(true);
  const [preferGrid, setPreferGrid] = useState(true);
  const { width, fontScale } = useWindowDimensions();
  const supportsGrid = width >= 320 && fontScale <= 1.15;
  const grid = supportsGrid && preferGrid;
  const [expanded, setExpanded] = useState(false);
  const query = search.trim().toLowerCase();
  const matches = (...values: string[]) =>
    !query || values.some((s) => s?.toLowerCase().includes(query));
  const history = filter === "History";
  const summaryRows = [
    ["Conditions", state.profile.conditions],
    ["Allergies", state.profile.allergies],
    ["Medicines", state.profile.medicines],
    ["Care notes", state.profile.notes],
  ].filter(
    ([label, value]) => !query || (value?.trim() && matches(label, value)),
  );
  const showSummary = (filter === "All" || history) && summaryRows.length > 0;
  const records = state.records
    .filter(
      (r) =>
        (filter === "All" || r.category === filter) &&
        matches(r.name, r.category),
    )
    .sort((a, b) => {
      const order =
        a.date.localeCompare(b.date) ||
        (a.provenance?.createdAt ?? "").localeCompare(
          b.provenance?.createdAt ?? "",
        );
      return newest ? -order : order;
    });
  const showPlans = ["All", "Care plans", "Prescription"].includes(filter);
  const plans = showPlans
    ? state.consultations.filter((n) =>
        matches(
          "Consultation care plan",
          n.text,
          n.prescription,
          providers.find((p) => p.id === n.providerId)?.name || "Care team",
        ),
      )
    : [];
  const noResults =
    !records.length && !plans.length && !(showSummary && (history || query));
  const filtering = !!query || filter !== "All";
  return (
    <View style={{ gap: 16 }}>
      <RecordSearch
        query={search}
        setQuery={setSearch}
        filter={filter}
        setFilter={(value) => {
          setFilter(value);
          if (value === "History") setExpanded(true);
        }}
      />
      {showSummary && (
        <HealthSummary
          rows={summaryRows}
          expanded={expanded}
          canEdit={state.session?.role === "Patient"}
          toggle={() => setExpanded(!expanded)}
        />
      )}
      {!!records.length && (
        <View style={{ gap: 10 }}>
          <View
            style={[
              styles.row,
              { justifyContent: "space-between", flexWrap: "wrap", rowGap: 0 },
            ]}
          >
            <View style={[styles.row, { gap: 8 }]}>
              <Text accessibilityRole="header" style={ui.heading}>
                Documents
              </Text>
              <Text style={ui.count}>{records.length}</Text>
            </View>
            <View style={[styles.row, { gap: 6 }]}>
              {records.length > 1 && (
                <Touch
                  label={
                    newest
                      ? "Newest first, sort oldest first"
                      : "Oldest first, sort newest first"
                  }
                  style={ui.sort}
                  onPress={() => setNewest(!newest)}
                >
                  <Text style={ui.sortLabel}>
                    {newest ? "Newest" : "Oldest"}
                  </Text>
                  <Icon
                    name={newest ? "arrow-down" : "arrow-up"}
                    size={15}
                    color={theme.muted}
                  />
                </Touch>
              )}
              {supportsGrid && (
                <>
                  {records.length > 1 && <View style={ui.rule} />}
                  <Touch
                    style={ui.control}
                    label={grid ? "Show as list" : "Show as grid"}
                    onPress={() => setPreferGrid(!preferGrid)}
                  >
                    <Icon
                      name={grid ? "list-outline" : "grid-outline"}
                      color={theme.ink}
                      size={21}
                    />
                  </Touch>
                </>
              )}
            </View>
          </View>
          <RecordGroup
            grid={grid}
            previewImages
            records={records}
            readOnly={state.session?.role === "Family"}
          />
        </View>
      )}
      {!!plans.length && (
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={ui.heading}>
            Care plans
          </Text>
          {plans.map((n) => (
            <Card key={n.id} style={ui.card}>
              <View style={styles.row}>
                <View style={[ui.tile, { backgroundColor: theme.mint }]}>
                  <Icon name="clipboard-outline" />
                </View>
                <View style={{ flex: 1 }}>
                  <Title small>Consultation care plan</Title>
                  <Text style={ui.meta}>
                    {providers.find((p) => p.id === n.providerId)?.name ||
                      "Care team"}
                  </Text>
                </View>
              </View>
              <Body>{n.text}</Body>
              <View style={{ gap: 4 }}>
                <Text style={ui.filename}>Prescription & instructions</Text>
                <Body>{n.prescription || "None entered"}</Body>
              </View>
              {!!n.followUp && (
                <Chip title={"Follow-up · " + formatDate(n.followUp)} />
              )}
              {!!n.visitId && (
                <Button
                  title="Open visit & follow-up"
                  secondary
                  onPress={() =>
                    router.push({
                      pathname: "/visit/[id]",
                      params: { id: n.visitId },
                    })
                  }
                />
              )}
            </Card>
          ))}
        </View>
      )}
      {noResults && (
        <Empty
          title={filtering ? "No matching records" : "No documents yet"}
          body={
            filtering
              ? "Try a different name or record type."
              : "Lab reports, prescriptions and other documents will appear here."
          }
          icon="folder-open-outline"
          action={filtering ? "Clear filters" : undefined}
          onPress={() => {
            setFilter("All");
            setSearch("");
          }}
        />
      )}
    </View>
  );
}

const ui = StyleSheet.create({
  card: {
    backgroundColor: "white",
    borderColor: "#DCE8E3",
    borderRadius: 20,
    padding: 16,
    shadowOpacity: 0.03,
  },
  heading: {
    color: theme.ink,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: "700",
    letterSpacing: -0.35,
  },
  group: { gap: 0, padding: 0, paddingHorizontal: 16, borderColor: "#E1EAE6" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -6,
    rowGap: 12,
  },
  cell: { width: "50%", paddingHorizontal: 6 },
  gridCard: {
    borderRadius: 19,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: "#DAE6E1",
    padding: 6,
    minHeight: "100%",
  },
  cover: {
    borderRadius: 14,
    paddingTop: 10,
    paddingHorizontal: 10,
    overflow: "hidden",
    gap: 11,
  },
  coverHeading: { flexDirection: "row", gap: 5, alignItems: "center" },
  category: { fontSize: 12, fontWeight: "600", lineHeight: 16, flexShrink: 1 },
  coverArt: {
    height: 98,
    marginBottom: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: { flex: 1, minWidth: 0, gap: 5 },
  gridBody: {
    paddingHorizontal: 5,
    paddingTop: 11,
    paddingBottom: 7,
    gap: 6,
    flexGrow: 1,
    justifyContent: "space-between",
  },
  gridName: { fontSize: 14, lineHeight: 20, letterSpacing: -0.1 },
  file: { flexDirection: "row", alignItems: "center", gap: 13 },
  preview: {
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
  },
  fileContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 18,
    minHeight: 84,
  },
  divider: { borderTopWidth: 1, borderTopColor: "#E9EEEC" },
  tile: {
    width: 42,
    height: 46,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  filename: {
    color: theme.ink,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  meta: { color: "#546B76", fontSize: 13, lineHeight: 18 },
  status: { color: "#0A705B", fontSize: 13, lineHeight: 18, fontWeight: "600" },
  summary: { backgroundColor: "#EBF5F0", borderRadius: 22, overflow: "hidden" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    gap: 14,
    minHeight: 90,
    paddingVertical: 8,
  },
  art: { marginLeft: -5 },
  bannerTitle: {
    color: "white",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 23,
    letterSpacing: -0.4,
  },
  caption: { color: "#D2EDE4", fontSize: 13, lineHeight: 18 },
  disclosure: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  summaryDetails: { gap: 12, padding: 18 },
  detailLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    color: "#126753",
  },
  search: {
    backgroundColor: "white",
    borderRadius: 16,
    borderColor: "#DCE8E3",
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 15,
  },
  searchField: { flex: 1, flexDirection: "row", gap: 9, alignItems: "center" },
  rule: { height: 18, width: 1, backgroundColor: "#DCE5E1" },
  sortLabel: { color: "#49615E", fontSize: 13, fontWeight: "600" },
  input: {
    // The search container draws one focus ring around the field and its controls.
    ...(Platform.OS === "web"
      ? {
          outlineStyle: "solid" as const,
          outlineWidth: 0,
          outlineColor: "transparent",
        }
      : {}),
    flex: 1,
    minWidth: 0,
    paddingVertical: 10,
    paddingRight: 6,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 46,
    color: theme.ink,
  },
  focus: {
    borderColor: theme.green,
    ...(Platform.OS === "web"
      ? {
          outlineWidth: 1,
          outlineColor: theme.green,
          outlineStyle: "solid" as const,
        }
      : {}),
  },
  control: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  quickFilters: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 7,
  },
  quickChoice: { flexGrow: 1, maxWidth: 175 },
  pill: {
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: "#DFE8E5",
    borderRadius: 22,
  },
  widePill: { paddingHorizontal: 12 },
  pillText: { fontSize: 13, fontWeight: "600", color: "#3B5356" },
  selected: { backgroundColor: theme.green, borderColor: theme.green },
  selectedText: { color: "white" },
  filter: { width: 44, height: 44, paddingHorizontal: 0 },
  applied: {
    backgroundColor: theme.green,
    alignSelf: "flex-start",
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 15,
    borderRadius: 24,
  },
  appliedLabel: { color: "white", fontSize: 13, fontWeight: "600" },
  sort: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44 },
  count: {
    color: "#0A705B",
    fontWeight: "700",
    fontSize: 12,
    lineHeight: 20,
    paddingHorizontal: 7,
    borderRadius: 10,
    backgroundColor: theme.mint,
    overflow: "hidden",
  },
});
