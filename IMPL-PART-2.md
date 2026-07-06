The following is he slot two specification for the warehouse rootic simulation.

Effectively what's going on here is a policy DSL on the left-hand view with an actual simulation and right hand view that shows a bunch of robots, moving around in a warehouse behaving with respect to the policy outlined in the DSL. Which is again defined in the left-hand.

The simulation will be 3-D so that it's just a little more engaging visually but that's a little more than an extra note. The main benefit of the simulation is just to make it visually apparent to the user how the DSL impacts the system.

In a way this is intended to follow through with what you could have built from the first slot, which is the language workbench. And that this DSL here would be something that you made in the first part.

### Features

A Monaco-based editor and left-hand side

Visual render in the RHS

Diagnostic from the editor.

Syntax highlighting

Other syntax stuff & details, nothing too wild.

Simulation details summarizing overall behavior on the right.

Diagnostics from the simulation that the user can see.

AI that responds to user requests to alter the simulation, modify the running policy, and observes real-world results from the simulation to see if it worked.

### Simulation Details

Okay, the simulation will have robots with batteries and so the robots eventually have to recharge. They're charging stations. The robots navigate through a warehouse, effectively a typology where there are storage bins and units, kind of towers I guess, in between. And so there's little alleys and ways that the robots can go between. They can store anywhere between maybe 5 to 10 items, let's say, maybe 5 to keep it simple or 3. And there are channels on the edges somewhere where items come in and items are requested to be taken out or delivered. And so it is a classic warehouse. So there's an optimization for storage, for throughput, and for battery usage. Robots can run out of power.

The policies impact the prioritization of tasks for the robot when they should recharge, when they should pick up items, when they should deliver items, where they should be storing items, search algorithms for how to reach a place like A\* or some heuristic like Manhattan distance and the simulation should have an overall summary about throughput. So items in per second, items out per second for storage, average power, average number of completed orders, the orders have a time frame so they expire or something that would make sense.

And keep in mind this is all just very general. I'm just dictating this actually so there are some typos in how I am talking But more or less this should describe the simulation behavior in a way that could be Helped with by an AI that can watch the simulation see the telemetry and then actually update the policies to try and correct for things that aren't working correctly And let's say the input is deterministic in one setting and randomize in another so Input orders and the words themselves can be maybe different colors like red green blue orange purple pink white yellow Just again a simplification

### Technologies

For a technology stack. I'm assuming that we will be going with React again. I think in this case we're going to have it be fully web-based as opposed to the language workbench, which is a localized app that runs natively. The benefit of this is that a simulation can be showed in browser, which is quite nice. Actually, I take that back because we need to have the AI running and the AI is running in the web, then it's difficult to show this. So no, we'll make this an app as well to keep it consistent for the AI thing. If we do come up with a better solution for how to run a model without burning a ridiculous amount of tokens in the web, then we will apply that at a later point.

For the editor, we'll use Monaco, for the base we'll use react, it'll all be TypeScript and then for the simulation we'll probably use web GPU and we'll go from there I think we don't need to do too much else and then for the simulation can just be the simulation is just a by tick system so that we just graphically update based on what's going on in the background.

The simulation is too slow. We could maybe do something in a different language and then display with that something embedded like maybe Zig but we'll see. That's not something we want to do right now. I think we'll try and keep it natively. All together in one language and then if something doesn't work we will address it when we come up to that problem.

### Notes

This demo should be as informative as it is playful. It's effectively a more generalizable showcase as opposed to language workbench setup for Langium Studio which is very specific and specialized and highly unique and again some domain specific and this is also domain specific but the difference is that it's a little more visually engaged so even people who aren't familiar with work with warehouse automation will still be able to follow along with things and see, right, there's policies that are better than others depending on circumstances and we can demonstrate that we can build an AI specific application or a domain specific AI application to clarify that can take in data from a DSL, work on that DSL, understand its syntax and semantics and then also look at a running system and understand how that DSL is connected to that system and being able to take feedback from that system in the form of telemetry and use it to modify the DSL in a way that actually will create a desired effect and also doing this while the user is asking
