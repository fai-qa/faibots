# fai in the desktop app

This component reuses the fai character kit's procedural geometry and pose sampler. The same character identifies the Windows app, its installer, and its tray and desktop shortcuts. The empty face, separate upper and lower frame, blue eyes and floating silhouette stay the same.

Use `<FaiAvatar size={32} title="fai" state={phase} />` where `phase` is current application activity. Omit `state` for history and other still illustrations. The component never starts a task, microphone or model connection. Reading, idle and waiting use the listening pose; thinking and tools use thinking; writing uses guiding. Existing success and wink poses remain in the geometry for later explicit events, but this integration does not manufacture completion events.

Below 64 pixels, the kit's SVG fallback silhouette has a quiet edge for light backgrounds. At larger sizes, the existing model is rendered with transparent WebGL. SVG remains available if WebGL creation fails or its context is lost. Forced colors uses SVG. The accessible name is on one wrapper; internal visuals are decorative.

Motion stops for OS reduced motion, hidden documents and offscreen avatars. Still illustrations draw once. Each 3D instance owns one animation frame loop and releases listeners, observers and GPU resources on unmount. The reusable geometry and WebGL renderer have no external runtime dependencies.
