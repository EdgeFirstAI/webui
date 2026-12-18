// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const MEMORY_OPTIONS = [
    ['forget', 'Forget at once'],
    ['hold', 'Remember for a time'],
    ['always', 'Remember always'],
]

function labelled(text, control) {
    const label = document.createElement('label')
    label.className = 'nav-demo-field'
    const span = document.createElement('span')
    span.textContent = text
    label.append(span, control)
    return label
}

function select(testId, options) {
    const element = document.createElement('select')
    element.className = 'nav-control'
    element.dataset.testid = testId
    for (const [value, text] of options) {
        const option = document.createElement('option')
        option.value = value
        option.textContent = text
        element.append(option)
    }
    return element
}

function checkbox(testId, text) {
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.dataset.testid = testId
    const label = document.createElement('label')
    label.className = 'nav-demo-field'
    label.append(input, ` ${text}`)
    return { input, label }
}

function button(testId, text) {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'nav-control'
    element.dataset.testid = testId
    element.textContent = text
    return element
}

/**
 * Build the simulation controls in `container`: scene, restart, loop, pause, step, speed, memory policy and
 * whether the plan may cross remembered cells.
 * @param {HTMLElement} container Emptied and filled once.
 * @param {object} opts
 * @param {{scene: string, setScene: function(string): void, restart: function(): void, loop: boolean,
 *   setLoop: function(boolean): void, paused: boolean, pause: function(): void, resume: function(): void,
 *   stepOnce: function(): void, speed: number, setSpeed: function(number): void,
 *   policy: {memory: string, planThroughRemembered: boolean}, setPolicy: function(object): void}} opts.controls
 *   The mock transport's controls.
 * @param {{name: string, title: string}[]} opts.scenes Scene choices in display order.
 * @param {number[]} opts.speeds Speed choices, multiples of real time.
 * @param {function(string): void} [opts.onSceneChange] Called with the scene name after a scene is chosen.
 * @returns {function(): void} Shows the current state of the controls.
 */
export function createDemoBar(container, { controls, scenes, speeds, onSceneChange = () => {} }) {
    container.replaceChildren()
    const scene = select('navigation-select-scene', scenes.map((s) => [s.name, s.title]))
    const restart = button('navigation-button-restart', 'Restart')
    const loop = checkbox('navigation-toggle-loop', 'Loop')
    const pause = button('navigation-button-pause', 'Pause')
    const step = button('navigation-button-step', 'Step')
    const speed = select('navigation-select-speed', speeds.map((x) => [String(x), `${x}×`]))
    const memory = select('navigation-select-memory', MEMORY_OPTIONS)
    const planRemembered = checkbox('navigation-toggle-plan-remembered', 'Plan through remembered cells')
    const tag = document.createElement('span')
    tag.className = 'nav-demo-tag'
    tag.textContent = 'Simulated'

    container.append(
        labelled('Scene', scene), restart, loop.label, pause, step, labelled('Speed', speed), labelled('Memory', memory),
        planRemembered.label, tag,
    )

    function update() {
        scene.value = controls.scene
        loop.input.checked = controls.loop
        pause.textContent = controls.paused ? 'Resume' : 'Pause'
        pause.setAttribute('aria-pressed', String(controls.paused))
        step.disabled = !controls.paused
        speed.value = String(controls.speed)
        const { memory: policyMemory, planThroughRemembered } = controls.policy
        memory.value = policyMemory
        planRemembered.input.checked = Boolean(planThroughRemembered)
    }

    const setPolicy = () => controls.setPolicy({ ...controls.policy, memory: memory.value, planThroughRemembered: planRemembered.input.checked })

    scene.addEventListener('change', () => {
        controls.setScene(scene.value)
        onSceneChange(controls.scene)
        update()
    })
    restart.addEventListener('click', () => {
        controls.restart()
        update()
    })
    loop.input.addEventListener('change', () => {
        controls.setLoop(loop.input.checked)
        update()
    })
    pause.addEventListener('click', () => {
        if (controls.paused) controls.resume()
        else controls.pause()
        update()
    })
    step.addEventListener('click', () => controls.stepOnce())
    speed.addEventListener('change', () => {
        controls.setSpeed(Number(speed.value))
        update()
    })
    memory.addEventListener('change', () => {
        setPolicy()
        update()
    })
    planRemembered.input.addEventListener('change', () => {
        setPolicy()
        update()
    })

    update()
    return update
}
