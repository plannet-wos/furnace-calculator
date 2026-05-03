import { Component } from '@angular/core';
import { CalculatorComponent } from './features/calculator/calculator';
import { AppSwitcherComponent } from './shared/app-switcher/app-switcher';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CalculatorComponent, AppSwitcherComponent],
  template: `<app-calculator /><app-switcher />`,
})
export class App {}
