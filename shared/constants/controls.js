// Phase 8: control and layout constants.
//
// Framework-free so the maths and the merged action state can be unit-tested
// without a browser, and so the settings screen, the touch controls and the
// player all read the same numbers.

/** Where the touch controls sit. Sizes are logical pixels at HUD scale 1. */
export const TOUCH_LAYOUT = {
  joystickRadius: 62,
  joystickThumbRadius: 26,
  joystickMargin: 26,
  sprintRadius: 34,
  interactRadius: 38,
  abilityRadius: 26,
  abilityGap: 10,
  /** Below this many logical pixels of height the HUD switches to compact. */
  compactHeight: 430,
};

/** Multipliers applied to every touch control. */
export const JOYSTICK_SIZE_SCALE = { small: 0.82, medium: 1, large: 1.22 };

/** Dead zone as a fraction of the stick radius. */
export const STICK_DEADZONE = 0.16;

export const DEFAULT_TOUCH_SETTINGS = {
  /** 'auto' shows touch controls only on a touch device; 'on' and 'off' force it. */
  touchControls: 'auto',
  /** Multiplier on stick travel, 0.5 to 1.5. */
  touchSensitivity: 1,
  joystickSize: 'medium',
  /** 'normal' or 'large' HUD text and controls. */
  hudScale: 'normal',
  /** 'right' (default) or 'left' puts the ability column on that side. */
  abilityLayout: 'right',
};

export const TOUCH_ENUMS = {
  touchControls: ['auto', 'on', 'off'],
  joystickSize: ['small', 'medium', 'large'],
  hudScale: ['normal', 'large'],
  abilityLayout: ['right', 'left'],
};
