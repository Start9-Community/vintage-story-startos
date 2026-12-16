import { sdk } from '../sdk'
import { configureServer } from './configureServer'
import { editGameRules } from './editGameRules'
import { gameRulesJson } from './gameRulesJson'
import { getServerInfo } from './getServerInfo'
import { manageAdmins } from './manageAdmins'
import { manageWhitelist } from './manageWhitelist'
import { performance } from './performance'
import { runConsoleCommand } from './runConsoleCommand'
import { copyWorldAction } from './worlds/copyWorld'
import { deleteWorld } from './worlds/deleteWorld'
import { importWorld } from './worlds/importWorld'
import { newWorld } from './worlds/newWorld'
import { scheduleCopies } from './worlds/scheduleCopies'
import { switchWorld } from './worlds/switchWorld'

export const actions = sdk.Actions.of()
  // Setup
  .addAction(configureServer)
  // Worlds
  .addAction(switchWorld)
  .addAction(newWorld)
  .addAction(copyWorldAction)
  .addAction(scheduleCopies)
  .addAction(importWorld)
  .addAction(deleteWorld)
  // Game
  .addAction(editGameRules)
  .addAction(gameRulesJson)
  .addAction(performance)
  .addAction(runConsoleCommand)
  // Players
  .addAction(manageWhitelist)
  .addAction(manageAdmins)
  // Info
  .addAction(getServerInfo)
