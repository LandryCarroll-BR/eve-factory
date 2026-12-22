/**
 * The app's styled kit components: each `effect/ui/kit` control drawn and
 * classed once here, so screens use these and never repeat the markup.
 * State shows through the data attributes the kit writes (see styles.css).
 */
import * as Schema from "effect/Schema"
import { UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { Collapsible, Field, Input, Select } from "effect/ui/kit"

export const SelectItem = Schema.Struct({ value: Schema.String, label: Schema.String })
export type SelectItem = typeof SelectItem.Type

/** Items whose label is their value. */
export const itemsOf = (values: ReadonlyArray<string | number>): ReadonlyArray<SelectItem> =>
  values.map((v) => ({ value: String(v), label: String(v) }))

const AppSelectMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String },
})

/** The climber picked a value other than the current one. */
export const AppSelectEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

/**
 * A kit `Select` that keeps whether it is open, so callers own only the value.
 * `prop` draws a row of the Plan tab's property list (label left, value and
 * chevron right); `field` draws a form field (label over a full-width trigger).
 */
export const AppSelect = Html.component({
  name: "AppSelect",
  props: Schema.Struct({
    label: Schema.String,
    value: Schema.String,
    items: Schema.Array(SelectItem),
    disabled: Schema.optional(Schema.Boolean),
    variant: Schema.optional(Schema.Literals(["prop", "field"])),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: AppSelectMessage,
  events: AppSelectEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    // Like a native select, picking the current value changes nothing.
    Picked: ($, { value }) =>
      value === $.props.value ? $.evolve({ open: false }) : $.evolve({ open: false }).emit(AppSelectEvents.Picked({ value })),
  },
  view: (h, model) => {
    const { label, value, items, disabled } = h.props
    const prop = h.props.variant === "prop"
    return Select(h, {
      props: { open: model.open, value, items, disabled: disabled === true },
      onEmit: {
        RequestedOpen: () => AppSelectMessage.RequestedOpen(),
        RequestedClose: () => AppSelectMessage.RequestedClose(),
        Picked: ({ value }) => AppSelectMessage.Picked({ value: String(value) }),
        Settled: () => undefined,
      },
      view: (select) =>
        h.div.class(prop ? "prop select-prop" : "field select-field").children(
          select.label(h.div.class(prop ? "prop-label" : "field-label")).children(label),
          select.trigger(h.button.class("select-trigger")).children(
            select.value(h.span.class("select-value")),
            select.icon(h.span.class("chevron").attr("aria-hidden", "true")),
          ),
          select.positioner(h.div.class("select-positioner")).children(
            select.popup(h.div.class("select-popup")).children(
              ...items.map((item) =>
                select.item({ element: h.div.class("select-item"), value: item.value }).children(
                  select.itemText(h.div).children(item.label),
                  select.itemIndicator({ element: h.span.class("select-check").attr("aria-hidden", "true"), value: item.value })?.children("✓"),
                ),
              ),
            ),
          ),
        ),
    })
  },
})

type FieldOptions<M> = {
  /** Two fields under one parent each need a stable key. */
  readonly key: string
  readonly label: string
  readonly value: string
  readonly onUpdate: (value: string) => M
  /** Shown under the control, and marks it invalid. */
  readonly error?: string | null
  readonly disabled?: boolean
}

/** A labelled text input: a kit `Field` around a kit `Input`. Chain native attributes on `input`. */
export const TextField = <M>(
  h: Html.H<M>,
  options: FieldOptions<M> & {
    readonly input?: (input: ReturnType<typeof Input<M>>) => ReturnType<typeof Input<M>>
  },
) =>
  Field(h, {
    key: options.key,
    props: { invalid: options.error != null ? true : undefined, disabled: options.disabled },
    view: (field) => {
      const input = Input(h, {
        element: field.control(h.input),
        props: { value: options.value, disabled: options.disabled },
        onUpdate: ({ value }) => options.onUpdate(value),
      })
      return field.root(h.div.class("field")).children(
        field.label(h.label.class("field-label")).children(options.label),
        options.input ? options.input(input) : input,
        field.error(h.p.class("field-error"))?.children(options.error),
      )
    },
  })

/** A labelled multi-line text field: a kit `Field` around a `<textarea>`. */
export const TextAreaField = <M>(
  h: Html.H<M>,
  options: FieldOptions<M> & { readonly rows?: number; readonly maxLength?: number },
) =>
  Field(h, {
    key: options.key,
    props: { invalid: options.error != null ? true : undefined, disabled: options.disabled },
    view: (field) =>
      field.root(h.div.class("field")).children(
        field.label(h.label.class("field-label")).children(options.label),
        field
          .control(h.textarea)
          .attr("rows", String(options.rows ?? 3))
          .attr("maxlength", options.maxLength === undefined ? undefined : String(options.maxLength))
          .value(options.value)
          .on("input", ({ value }) => options.onUpdate(value)),
        field.error(h.p.class("field-error"))?.children(options.error),
      ),
  })

/**
 * A heading that shows and hides a panel: a kit `Collapsible`. `summary` is
 * drawn inside the trigger button, so keep it to phrasing content.
 */
export const Disclosure = <M, R = never>(
  h: Html.H<M>,
  options: {
    readonly key: string
    readonly open: boolean
    readonly onToggle: (open: boolean) => M
    readonly className: string
    /** Wrap the trigger in an `<h2>`, so the panel's title is also a heading. */
    readonly heading?: boolean
    readonly summary: View.Children<M, never>
    readonly panel: View.Children<M, R>
  },
) =>
  Collapsible(h, {
    key: options.key,
    // Closed panels stay in the page, hidden until find-in-page opens them.
    props: { open: options.open, hiddenUntilFound: true },
    onEmit: { Toggled: ({ open }) => options.onToggle(open), Settled: () => undefined },
    view: (c) =>
      c.root(h.div.class("disclosure", options.className)).children(
        options.heading === true
          ? h.h2.class("disclosure-heading").children(c.trigger(h.button.class("disclosure-trigger")).children(...options.summary))
          : c.trigger(h.button.class("disclosure-trigger")).children(...options.summary),
        c.panel(h.div.class("disclosure-panel"))?.children(...options.panel),
      ),
  })
